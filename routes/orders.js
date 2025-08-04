const express = require('express');
const { body, query, validationResult } = require('express-validator');
const Order = require('../models/Order');
const Product = require('../models/Product');
const Vendor = require('../models/Vendor');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { auth, authorize } = require('../middleware/auth');
const { documentUpload } = require('../config/cloudinary');

const router = express.Router();

// @route   POST /api/orders
// @desc    Create bulk order
// @access  Private (Entrepreneurs only)
router.post('/', [
  auth,
  authorize('entrepreneur'),
  body('vendorId')
    .isMongoId()
    .withMessage('Valid vendor ID is required'),
  body('items')
    .isArray({ min: 1 })
    .withMessage('Items array is required with at least one item'),
  body('items.*.productId')
    .isMongoId()
    .withMessage('Valid product ID is required for each item'),
  body('items.*.quantity')
    .isInt({ min: 1 })
    .withMessage('Quantity must be at least 1 for each item'),
  body('paymentMethod')
    .isIn(['cash_on_delivery', 'advance_payment', 'credit_30_days', 'credit_60_days', 'letter_of_credit'])
    .withMessage('Invalid payment method'),
  body('shippingDetails.address')
    .notEmpty()
    .withMessage('Shipping address is required')
], async (req, res) => {
  try {
    // Check for validation errors
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { vendorId, items, paymentMethod, shippingDetails, notes } = req.body;

    // Verify vendor exists and is accepted by entrepreneur
    const vendor = await Vendor.findOne({ userId: vendorId })
      .populate('userId', 'name email businessName');

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor not found'
      });
    }

    if (!vendor.isAcceptedBy(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: 'You must be accepted by this vendor to place orders'
      });
    }

    // Validate products and calculate total
    const productIds = items.map(item => item.productId);
    const products = await Product.find({
      _id: { $in: productIds },
      vendorId: vendor._id,
      isActive: true
    });

    if (products.length !== items.length) {
      return res.status(400).json({
        success: false,
        message: 'Some products not found or inactive'
      });
    }

    // Validate quantities and calculate prices
    const orderItems = [];
    let totalAmount = 0;

    for (const item of items) {
      const product = products.find(p => p._id.toString() === item.productId);
      
      // Check minimum order quantity
      if (item.quantity < product.minimumOrderQuantity) {
        return res.status(400).json({
          success: false,
          message: `Minimum order quantity for ${product.title} is ${product.minimumOrderQuantity}`
        });
      }

      // Check stock availability
      if (!product.isInStock(item.quantity)) {
        return res.status(400).json({
          success: false,
          message: `Insufficient stock for ${product.title}. Available: ${product.stock.available - product.stock.reserved}`
        });
      }

      const unitPrice = product.price.amount;
      const itemTotal = unitPrice * item.quantity;

      orderItems.push({
        productId: product._id,
        quantity: item.quantity,
        unitPrice,
        totalPrice: itemTotal,
        specifications: item.specifications
      });

      totalAmount += itemTotal;

      // Reserve stock
      await product.reserveStock(item.quantity);
    }

    // Create order
    const order = new Order({
      entrepreneurId: req.user._id,
      vendorId,
      items: orderItems,
      totalAmount,
      paymentMethod,
      shippingDetails,
      notes: {
        entrepreneurNotes: notes?.entrepreneurNotes
      }
    });

    await order.save();

    // Populate order details
    await order.populate([
      { path: 'entrepreneurId', select: 'name email businessName' },
      { path: 'vendorId', select: 'name email businessName' },
      { path: 'items.productId', select: 'title images price' }
    ]);

    // Create notification for vendor
    await Notification.createNotification(
      vendorId,
      'order_placed',
      'New Order Received',
      `${req.user.name} placed a new order worth ${totalAmount} ${order.currency}`,
      {
        orderId: order._id,
        orderNumber: order.orderNumber,
        totalAmount
      },
      `/orders/${order._id}`,
      'high'
    );

    // Emit real-time notification
    const io = req.app.get('io');
    if (io) {
      io.to(`user_${vendorId}`).emit('new_notification', {
        type: 'order_placed',
        orderId: order._id,
        orderNumber: order.orderNumber,
        entrepreneurName: req.user.name,
        totalAmount
      });
    }

    res.status(201).json({
      success: true,
      message: 'Order placed successfully',
      data: { order }
    });

  } catch (error) {
    console.error('Create order error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while creating order'
    });
  }
});

// @route   GET /api/orders
// @desc    Get user's orders
// @access  Private
router.get('/', [
  auth,
  query('status').optional().isIn(['pending', 'accepted', 'rejected', 'in_production', 'ready_to_ship', 'shipped', 'delivered', 'completed', 'cancelled']),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 50 })
], async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;

    let orders;
    if (req.user.role === 'entrepreneur') {
      orders = await Order.findByEntrepreneur(req.user._id, status);
    } else if (req.user.role === 'vendor') {
      orders = await Order.findByVendor(req.user._id, status);
    } else {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only entrepreneurs and vendors can view orders.'
      });
    }

    // Pagination
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const paginatedOrders = orders.slice(skip, skip + parseInt(limit));

    res.json({
      success: true,
      data: {
        orders: paginatedOrders,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(orders.length / parseInt(limit)),
          totalOrders: orders.length,
          hasNext: skip + paginatedOrders.length < orders.length,
          hasPrev: parseInt(page) > 1
        }
      }
    });

  } catch (error) {
    console.error('Get orders error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching orders'
    });
  }
});

// @route   GET /api/orders/stats
// @desc    Get order statistics for user
// @access  Private
router.get('/stats', auth, async (req, res) => {
  try {
    const userId = req.user._id;
    const userRole = req.user.role;

    let filter = {};
    if (userRole === 'entrepreneur') {
      filter.entrepreneurId = userId;
    } else if (userRole === 'vendor') {
      filter.vendorId = userId;
    } else if (userRole !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Get order statistics
    const totalOrders = await Order.countDocuments(filter);
    const pendingOrders = await Order.countDocuments({ ...filter, status: 'pending' });
    const acceptedOrders = await Order.countDocuments({ ...filter, status: 'accepted' });
    const completedOrders = await Order.countDocuments({ ...filter, status: 'completed' });
    const cancelledOrders = await Order.countDocuments({ ...filter, status: 'cancelled' });

    // Calculate total value
    const orders = await Order.find(filter);
    const totalValue = orders.reduce((sum, order) => sum + (order.totalAmount || 0), 0);

    // Get recent orders (last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const recentOrders = await Order.countDocuments({
      ...filter,
      createdAt: { $gte: thirtyDaysAgo }
    });

    res.json({
      success: true,
      data: {
        totalOrders,
        pendingOrders,
        acceptedOrders,
        completedOrders,
        cancelledOrders,
        totalValue,
        recentOrders
      }
    });

  } catch (error) {
    console.error('Get order stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching order statistics'
    });
  }
});

// @route   GET /api/orders/:orderId
// @desc    Get order details
// @access  Private
router.get('/:orderId', auth, async (req, res) => {
  try {
    const order = await Order.findById(req.params.orderId)
      .populate('entrepreneurId', 'name email businessName contact location')
      .populate('vendorId', 'name email businessName contact location')
      .populate('items.productId', 'title images price specifications')
      .populate('documents.uploadedBy', 'name role');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    // Check if user has access to this order
    const hasAccess = order.entrepreneurId._id.toString() === req.user._id.toString() ||
                     order.vendorId._id.toString() === req.user._id.toString() ||
                     req.user.role === 'admin';

    if (!hasAccess) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    res.json({
      success: true,
      data: { order }
    });

  } catch (error) {
    console.error('Get order error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching order'
    });
  }
});

// @route   PUT /api/orders/:orderId/status
// @desc    Update order status
// @access  Private (Vendors only for their orders)
router.put('/:orderId/status', [
  auth,
  authorize('vendor'),
  body('status')
    .isIn(['accepted', 'rejected', 'in_production', 'ready_to_ship', 'shipped', 'delivered', 'completed'])
    .withMessage('Invalid status'),
  body('notes')
    .optional()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Notes cannot exceed 500 characters'),
  body('trackingNumber')
    .optional()
    .trim()
    .isLength({ max: 100 })
    .withMessage('Tracking number cannot exceed 100 characters')
], async (req, res) => {
  try {
    // Check for validation errors
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { status, notes, trackingNumber } = req.body;

    const order = await Order.findById(req.params.orderId)
      .populate('entrepreneurId', 'name email')
      .populate('vendorId', 'name email');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    // Check if vendor owns this order
    if (order.vendorId._id.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You can only update your own orders.'
      });
    }

    // Handle specific status updates
    if (status === 'accepted') {
      await order.acceptOrder(notes);
    } else if (status === 'rejected') {
      await order.rejectOrder(notes);
      
      // Release reserved stock for rejected orders
      for (const item of order.items) {
        const product = await Product.findById(item.productId);
        if (product) {
          await product.releaseStock(item.quantity);
        }
      }
    } else {
      await order.updateStatus(status, notes);
      
      // Confirm sale for completed orders
      if (status === 'completed') {
        for (const item of order.items) {
          const product = await Product.findById(item.productId);
          if (product) {
            await product.confirmSale(item.quantity);
          }
        }
      }
    }

    // Update tracking number if provided
    if (trackingNumber && status === 'shipped') {
      order.shippingDetails.trackingNumber = trackingNumber;
      await order.save();
    }

    // Create notification for entrepreneur
    const statusMessages = {
      accepted: 'Your order has been accepted',
      rejected: 'Your order has been rejected',
      in_production: 'Your order is now in production',
      ready_to_ship: 'Your order is ready to ship',
      shipped: 'Your order has been shipped',
      delivered: 'Your order has been delivered',
      completed: 'Your order has been completed'
    };

    await Notification.createNotification(
      order.entrepreneurId._id,
      'order_status_update',
      'Order Status Updated',
      statusMessages[status],
      {
        orderId: order._id,
        orderNumber: order.orderNumber,
        status,
        trackingNumber
      },
      `/orders/${order._id}`,
      'medium'
    );

    // Emit real-time notification
    const io = req.app.get('io');
    if (io) {
      io.to(`user_${order.entrepreneurId._id}`).emit('order_status_update', {
        orderId: order._id,
        orderNumber: order.orderNumber,
        status,
        message: statusMessages[status]
      });
    }

    res.json({
      success: true,
      message: 'Order status updated successfully',
      data: { order }
    });

  } catch (error) {
    console.error('Update order status error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Server error while updating order status'
    });
  }
});

// @route   POST /api/orders/:orderId/documents
// @desc    Upload order documents
// @access  Private
router.post('/:orderId/documents', [
  auth,
  documentUpload.single('document'),
  body('type')
    .isIn(['invoice', 'receipt', 'shipping_label', 'quality_certificate', 'other'])
    .withMessage('Invalid document type')
], async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No document file provided'
      });
    }

    const { type } = req.body;

    const order = await Order.findById(req.params.orderId);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    // Check if user has access to this order
    const hasAccess = order.entrepreneurId.toString() === req.user._id.toString() ||
                     order.vendorId.toString() === req.user._id.toString();

    if (!hasAccess) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Add document to order
    await order.addDocument(type, req.file.path, req.user._id);

    res.json({
      success: true,
      message: 'Document uploaded successfully',
      data: {
        document: {
          type,
          url: req.file.path,
          uploadedBy: req.user._id,
          uploadedAt: new Date()
        }
      }
    });

  } catch (error) {
    console.error('Upload order document error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while uploading document'
    });
  }
});

// @route   POST /api/orders/:orderId/cancel
// @desc    Cancel order
// @access  Private
router.post('/:orderId/cancel', [
  auth,
  body('reason')
    .trim()
    .isLength({ min: 5, max: 500 })
    .withMessage('Cancellation reason must be between 5 and 500 characters')
], async (req, res) => {
  try {
    // Check for validation errors
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { reason } = req.body;

    const order = await Order.findById(req.params.orderId)
      .populate('entrepreneurId', 'name email')
      .populate('vendorId', 'name email');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    // Check if user can cancel this order
    const canCancel = order.entrepreneurId._id.toString() === req.user._id.toString() ||
                     order.vendorId._id.toString() === req.user._id.toString();

    if (!canCancel) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Cancel order
    await order.cancelOrder(reason, req.user._id);

    // Release reserved stock
    for (const item of order.items) {
      const product = await Product.findById(item.productId);
      if (product) {
        await product.releaseStock(item.quantity);
      }
    }

    // Create notification for the other party
    const otherPartyId = req.user._id.toString() === order.entrepreneurId._id.toString() 
      ? order.vendorId._id 
      : order.entrepreneurId._id;

    await Notification.createNotification(
      otherPartyId,
      'order_status_update',
      'Order Cancelled',
      `Order ${order.orderNumber} has been cancelled`,
      {
        orderId: order._id,
        orderNumber: order.orderNumber,
        reason
      },
      `/orders/${order._id}`,
      'high'
    );

    res.json({
      success: true,
      message: 'Order cancelled successfully',
      data: { order }
    });

  } catch (error) {
    console.error('Cancel order error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Server error while cancelling order'
    });
  }
});

// @route   GET /api/orders/statistics
// @desc    Get order statistics
// @access  Private (Vendors only)
router.get('/statistics', auth, authorize('vendor'), async (req, res) => {
  try {
    const stats = await Order.getStatistics(req.user._id);

    // Calculate additional metrics
    const totalOrders = stats.reduce((sum, stat) => sum + stat.count, 0);
    const totalRevenue = stats.reduce((sum, stat) => sum + (stat.totalAmount || 0), 0);

    res.json({
      success: true,
      data: {
        ordersByStatus: stats,
        totalOrders,
        totalRevenue,
        currency: 'PKR'
      }
    });

  } catch (error) {
    console.error('Get order statistics error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching order statistics'
    });
  }
});

module.exports = router;
