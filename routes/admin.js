const express = require('express');
const { body, query, validationResult } = require('express-validator');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const Mentor = require('../models/Mentor');
const Order = require('../models/Order');
const VendorSuggestion = require('../models/VendorSuggestion');
const Notification = require('../models/Notification');
const { auth, authorize } = require('../middleware/auth');

const router = express.Router();

// All admin routes require admin role
router.use(auth, authorize('admin'));

// @route   GET /api/admin/dashboard
// @desc    Get admin dashboard statistics
// @access  Private (Admin only)
router.get('/dashboard', async (req, res) => {
  try {
    // Get user statistics
    const userStats = await User.aggregate([
      {
        $group: {
          _id: '$role',
          count: { $sum: 1 }
        }
      }
    ]);

    // Get vendor verification statistics
    const vendorVerificationStats = await Vendor.aggregate([
      {
        $group: {
          _id: '$verified',
          count: { $sum: 1 }
        }
      }
    ]);

    // Get mentor verification statistics
    const mentorVerificationStats = await Mentor.aggregate([
      {
        $group: {
          _id: '$verificationStatus',
          count: { $sum: 1 }
        }
      }
    ]);

    // Get order statistics
    const orderStats = await Order.aggregate([
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          totalAmount: { $sum: '$totalAmount' }
        }
      }
    ]);

    // Get recent activity (last 30 days)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    
    const recentUsers = await User.countDocuments({
      createdAt: { $gte: thirtyDaysAgo }
    });

    const recentOrders = await Order.countDocuments({
      createdAt: { $gte: thirtyDaysAgo }
    });

    const recentSuggestions = await VendorSuggestion.countDocuments({
      createdAt: { $gte: thirtyDaysAgo }
    });

    // Get pending verifications
    const pendingVendorVerifications = await Vendor.countDocuments({
      verified: false,
      'verificationDocuments.businessLicense': { $ne: null }
    });

    const pendingMentorVerifications = await Mentor.countDocuments({
      verificationStatus: 'pending'
    });

    res.json({
      success: true,
      data: {
        userStats,
        vendorVerificationStats,
        mentorVerificationStats,
        orderStats,
        recentActivity: {
          newUsers: recentUsers,
          newOrders: recentOrders,
          newSuggestions: recentSuggestions
        },
        pendingVerifications: {
          vendors: pendingVendorVerifications,
          mentors: pendingMentorVerifications
        }
      }
    });

  } catch (error) {
    console.error('Get admin dashboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching admin dashboard'
    });
  }
});

// @route   GET /api/admin/users
// @desc    Get all users with filters
// @access  Private (Admin only)
router.get('/users', [
  query('role').optional().isIn(['entrepreneur', 'vendor', 'mentor', 'admin']),
  query('status').optional().isIn(['active', 'inactive', 'suspended', 'pending']),
  query('search').optional().isString(),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 })
], async (req, res) => {
  try {
    const {
      role,
      status,
      search,
      page = 1,
      limit = 20
    } = req.query;

    // Build filter query
    const filter = {};
    if (role) filter.role = role;
    if (status) filter.status = status;
    if (search) {
      filter.$or = [
        { name: new RegExp(search, 'i') },
        { email: new RegExp(search, 'i') },
        { businessName: new RegExp(search, 'i') }
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get users
    const users = await User.find(filter)
      .select('-passwordHash')
      .skip(skip)
      .limit(parseInt(limit))
      .sort({ createdAt: -1 });

    // Get total count for pagination
    const totalUsers = await User.countDocuments(filter);

    res.json({
      success: true,
      data: {
        users,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalUsers / parseInt(limit)),
          totalUsers,
          hasNext: skip + users.length < totalUsers,
          hasPrev: parseInt(page) > 1
        }
      }
    });

  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching users'
    });
  }
});

// @route   PUT /api/admin/users/:userId/status
// @desc    Update user status
// @access  Private (Admin only)
router.put('/users/:userId/status', [
  body('status')
    .isIn(['active', 'inactive', 'suspended'])
    .withMessage('Invalid status'),
  body('reason')
    .optional()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Reason cannot exceed 500 characters')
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

    const { status, reason } = req.body;

    const user = await User.findById(req.params.userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Prevent admin from suspending themselves
    if (user._id.toString() === req.user._id.toString() && status === 'suspended') {
      return res.status(400).json({
        success: false,
        message: 'You cannot suspend your own account'
      });
    }

    // Update user status
    user.status = status;
    await user.save();

    // Create notification for user
    if (status === 'suspended') {
      await Notification.createNotification(
        user._id,
        'system_update',
        'Account Suspended',
        reason || 'Your account has been suspended. Please contact support for more information.',
        { reason },
        null,
        'urgent'
      );
    } else if (status === 'active') {
      await Notification.createNotification(
        user._id,
        'system_update',
        'Account Activated',
        'Your account has been activated and you can now use all platform features.',
        {},
        null,
        'medium'
      );
    }

    res.json({
      success: true,
      message: `User status updated to ${status}`,
      data: { user: user.toJSON() }
    });

  } catch (error) {
    console.error('Update user status error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while updating user status'
    });
  }
});

// @route   GET /api/admin/vendors
// @desc    Get vendor verification queue
// @access  Private (Admin only)
router.get('/vendors', [
  query('verified').optional().isBoolean(),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 })
], async (req, res) => {
  try {
    const {
      verified,
      page = 1,
      limit = 20
    } = req.query;

    // Build filter query
    const filter = {};
    if (verified !== undefined) {
      filter.verified = verified === 'true';
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get vendors with user details
    const vendors = await Vendor.find(filter)
      .populate('userId', 'name email businessName contact location createdAt')
      .skip(skip)
      .limit(parseInt(limit))
      .sort({ createdAt: -1 });

    // Get total count for pagination
    const totalVendors = await Vendor.countDocuments(filter);

    res.json({
      success: true,
      data: {
        vendors,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalVendors / parseInt(limit)),
          totalVendors,
          hasNext: skip + vendors.length < totalVendors,
          hasPrev: parseInt(page) > 1
        }
      }
    });

  } catch (error) {
    console.error('Get vendors error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching vendors'
    });
  }
});

// @route   PUT /api/admin/vendors/:vendorId/verify
// @desc    Verify or reject vendor
// @access  Private (Admin only)
router.put('/vendors/:vendorId/verify', [
  body('action')
    .isIn(['approve', 'reject'])
    .withMessage('Action must be approve or reject'),
  body('reason')
    .optional()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Reason cannot exceed 500 characters')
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

    const { action, reason } = req.body;

    const vendor = await Vendor.findById(req.params.vendorId)
      .populate('userId', 'name email');

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor not found'
      });
    }

    // Update verification status
    vendor.verified = action === 'approve';
    await vendor.save();

    // Create notification for vendor
    const notificationType = action === 'approve' ? 'verification_approved' : 'verification_rejected';
    const title = action === 'approve' ? 'Verification Approved' : 'Verification Rejected';
    const content = action === 'approve' 
      ? 'Congratulations! Your vendor account has been verified. You can now receive orders from entrepreneurs.'
      : `Your vendor verification was rejected. ${reason || 'Please review your documents and try again.'}`;

    await Notification.createNotification(
      vendor.userId._id,
      notificationType,
      title,
      content,
      { reason },
      null,
      'high'
    );

    res.json({
      success: true,
      message: `Vendor ${action === 'approve' ? 'approved' : 'rejected'} successfully`,
      data: { vendor }
    });

  } catch (error) {
    console.error('Verify vendor error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while verifying vendor'
    });
  }
});

// @route   GET /api/admin/mentors
// @desc    Get mentor verification queue
// @access  Private (Admin only)
router.get('/mentors', [
  query('verificationStatus').optional().isIn(['pending', 'verified', 'rejected']),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 })
], async (req, res) => {
  try {
    const {
      verificationStatus,
      page = 1,
      limit = 20
    } = req.query;

    // Build filter query
    const filter = {};
    if (verificationStatus) {
      filter.verificationStatus = verificationStatus;
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get mentors with user details
    const mentors = await Mentor.find(filter)
      .populate('userId', 'name email businessName contact location createdAt')
      .skip(skip)
      .limit(parseInt(limit))
      .sort({ createdAt: -1 });

    // Get total count for pagination
    const totalMentors = await Mentor.countDocuments(filter);

    res.json({
      success: true,
      data: {
        mentors,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalMentors / parseInt(limit)),
          totalMentors,
          hasNext: skip + mentors.length < totalMentors,
          hasPrev: parseInt(page) > 1
        }
      }
    });

  } catch (error) {
    console.error('Get mentors error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching mentors'
    });
  }
});

// @route   PUT /api/admin/mentors/:mentorId/verify
// @desc    Verify or reject mentor
// @access  Private (Admin only)
router.put('/mentors/:mentorId/verify', [
  body('action')
    .isIn(['approve', 'reject'])
    .withMessage('Action must be approve or reject'),
  body('reason')
    .optional()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Reason cannot exceed 500 characters')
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

    const { action, reason } = req.body;

    const mentor = await Mentor.findById(req.params.mentorId)
      .populate('userId', 'name email');

    if (!mentor) {
      return res.status(404).json({
        success: false,
        message: 'Mentor not found'
      });
    }

    // Update verification status
    mentor.verificationStatus = action === 'approve' ? 'verified' : 'rejected';
    await mentor.save();

    // Create notification for mentor
    const notificationType = action === 'approve' ? 'verification_approved' : 'verification_rejected';
    const title = action === 'approve' ? 'Verification Approved' : 'Verification Rejected';
    const content = action === 'approve' 
      ? 'Congratulations! Your mentor account has been verified. You can now suggest vendors to entrepreneurs.'
      : `Your mentor verification was rejected. ${reason || 'Please review your documents and try again.'}`;

    await Notification.createNotification(
      mentor.userId._id,
      notificationType,
      title,
      content,
      { reason },
      null,
      'high'
    );

    res.json({
      success: true,
      message: `Mentor ${action === 'approve' ? 'approved' : 'rejected'} successfully`,
      data: { mentor }
    });

  } catch (error) {
    console.error('Verify mentor error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while verifying mentor'
    });
  }
});

// @route   GET /api/admin/orders
// @desc    Get all orders with filters
// @access  Private (Admin only)
router.get('/orders', [
  query('status').optional().isIn(['pending', 'accepted', 'rejected', 'in_production', 'ready_to_ship', 'shipped', 'delivered', 'completed', 'cancelled']),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 })
], async (req, res) => {
  try {
    const {
      status,
      page = 1,
      limit = 20
    } = req.query;

    // Build filter query
    const filter = {};
    if (status) filter.status = status;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get orders
    const orders = await Order.find(filter)
      .populate('entrepreneurId', 'name email businessName')
      .populate('vendorId', 'name email businessName')
      .skip(skip)
      .limit(parseInt(limit))
      .sort({ createdAt: -1 });

    // Get total count for pagination
    const totalOrders = await Order.countDocuments(filter);

    res.json({
      success: true,
      data: {
        orders,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalOrders / parseInt(limit)),
          totalOrders,
          hasNext: skip + orders.length < totalOrders,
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

// @route   GET /api/admin/analytics
// @desc    Get platform analytics
// @access  Private (Admin only)
router.get('/analytics', async (req, res) => {
  try {
    // Get user growth over time (last 12 months)
    const twelveMonthsAgo = new Date();
    twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12);

    const userGrowth = await User.aggregate([
      {
        $match: {
          createdAt: { $gte: twelveMonthsAgo }
        }
      },
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' },
            role: '$role'
          },
          count: { $sum: 1 }
        }
      },
      {
        $sort: { '_id.year': 1, '_id.month': 1 }
      }
    ]);

    // Get order analytics
    const orderAnalytics = await Order.aggregate([
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          totalRevenue: { $sum: '$totalAmount' },
          averageOrderValue: { $avg: '$totalAmount' }
        }
      }
    ]);

    // Get top vendors by orders
    const topVendors = await Order.aggregate([
      {
        $group: {
          _id: '$vendorId',
          orderCount: { $sum: 1 },
          totalRevenue: { $sum: '$totalAmount' }
        }
      },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'vendor'
        }
      },
      {
        $unwind: '$vendor'
      },
      {
        $project: {
          vendorName: '$vendor.name',
          businessName: '$vendor.businessName',
          orderCount: 1,
          totalRevenue: 1
        }
      },
      {
        $sort: { orderCount: -1 }
      },
      {
        $limit: 10
      }
    ]);

    // Get mentor effectiveness
    const mentorStats = await VendorSuggestion.aggregate([
      {
        $group: {
          _id: '$mentorId',
          totalSuggestions: { $sum: 1 },
          acceptedSuggestions: {
            $sum: { $cond: [{ $eq: ['$status', 'accepted'] }, 1, 0] }
          }
        }
      },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'mentor'
        }
      },
      {
        $unwind: '$mentor'
      },
      {
        $project: {
          mentorName: '$mentor.name',
          totalSuggestions: 1,
          acceptedSuggestions: 1,
          successRate: {
            $multiply: [
              { $divide: ['$acceptedSuggestions', '$totalSuggestions'] },
              100
            ]
          }
        }
      },
      {
        $sort: { successRate: -1 }
      },
      {
        $limit: 10
      }
    ]);

    res.json({
      success: true,
      data: {
        userGrowth,
        orderAnalytics: orderAnalytics[0] || { totalOrders: 0, totalRevenue: 0, averageOrderValue: 0 },
        topVendors,
        mentorStats
      }
    });

  } catch (error) {
    console.error('Get analytics error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching analytics'
    });
  }
});

module.exports = router;
