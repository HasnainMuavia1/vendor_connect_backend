const express = require('express');
const { body, query, validationResult } = require('express-validator');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const Product = require('../models/Product');
const VendorSuggestion = require('../models/VendorSuggestion');
const { auth, authorize, optionalAuth } = require('../middleware/auth');
const { productUpload, verificationUpload, deleteFromCloudinary } = require('../config/cloudinary');

const router = express.Router();

// @route   GET /api/vendors
// @desc    Get list of vendors with filters
// @access  Public
router.get('/', [
  query('industry').optional().isString(),
  query('location').optional().isString(),
  query('rating').optional().isFloat({ min: 0, max: 5 }),
  query('verified').optional().isBoolean(),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 50 })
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

    const {
      industry,
      location,
      rating,
      verified,
      page = 1,
      limit = 20
    } = req.query;

    // Build filter query
    const filter = {};
    if (industry) filter.industry = industry;
    if (rating) filter['rating.average'] = { $gte: parseFloat(rating) };
    if (verified !== undefined) filter.verified = verified === 'true';

    // Location filter (city-based)
    let userFilter = {};
    if (location) {
      userFilter['location.city'] = new RegExp(location, 'i');
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get vendors with user details
    const vendors = await Vendor.find(filter)
      .populate({
        path: 'userId',
        match: userFilter,
        select: 'name email businessName location profileImage contact'
      })
      .skip(skip)
      .limit(parseInt(limit))
      .sort({ 'rating.average': -1, createdAt: -1 });

    // Filter out vendors where user match failed
    const filteredVendors = vendors.filter(vendor => vendor.userId);

    // Get total count for pagination
    const totalVendors = await Vendor.countDocuments(filter);

    res.json({
      success: true,
      data: {
        vendors: filteredVendors,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalVendors / parseInt(limit)),
          totalVendors,
          hasNext: skip + filteredVendors.length < totalVendors,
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

// @route   GET /api/vendors/store
// @desc    Get current vendor's own store and products
// @access  Private (Vendors only)
router.get('/store', [
  auth,
  authorize('vendor')
], async (req, res) => {
  try {
    // Get vendor profile
    const vendor = await Vendor.findOne({ userId: req.user._id })
      .populate('userId', 'name email businessName location profileImage contact');

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor profile not found'
      });
    }

    // Get vendor's products (including inactive ones for their own view)
    const products = await Product.find({ 
      vendorId: vendor._id
    }).sort({ createdAt: -1 });

    res.json({
      success: true,
      data: {
        vendor,
        products,
        totalProducts: products.length
      }
    });

  } catch (error) {
    console.error('Get vendor own store error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching vendor store'
    });
  }
});

// @route   GET /api/vendors/:vendorId/store
// @desc    Get vendor's store and products
// @access  Public
router.get('/:vendorId/store', optionalAuth, async (req, res) => {
  try {
    const vendor = await Vendor.findOne({ userId: req.params.vendorId })
      .populate('userId', 'name email businessName location profileImage contact');

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor not found'
      });
    }

    // Get vendor's products
    const products = await Product.find({ 
      vendorId: vendor._id,
      isActive: true 
    }).sort({ createdAt: -1 });

    // Check if current user (if authenticated) has access to this vendor
    let hasAccess = true;
    if (req.user && req.user.role === 'entrepreneur') {
      hasAccess = vendor.isAcceptedBy(req.user._id);
    }

    res.json({
      success: true,
      data: {
        vendor,
        products,
        hasAccess,
        totalProducts: products.length
      }
    });

  } catch (error) {
    console.error('Get vendor store error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching vendor store'
    });
  }
});

// @route   POST /api/vendors/store/products
// @desc    Add product to vendor's store
// @access  Private (Vendors only)
router.post('/store/products', [
  auth,
  authorize('vendor'),
  productUpload.array('images', 5), // Allow up to 5 images
  body('title')
    .trim()
    .isLength({ min: 3, max: 200 })
    .withMessage('Title must be between 3 and 200 characters'),
  body('description')
    .trim()
    .isLength({ min: 10, max: 2000 })
    .withMessage('Description must be between 10 and 2000 characters'),
  body('price.amount')
    .isFloat({ min: 0 })
    .withMessage('Price must be a positive number'),
  body('price.unit')
    .isIn(['piece', 'kg', 'gram', 'liter', 'meter', 'yard', 'dozen', 'set', 'box', 'carton'])
    .withMessage('Invalid price unit'),
  body('category')
    .isIn([
      'raw_materials', 'finished_goods', 'machinery', 'tools', 'packaging',
      'electronics', 'textiles', 'food_items', 'chemicals', 'automotive_parts',
      'construction_materials', 'furniture', 'handicrafts', 'jewelry', 'other'
    ])
    .withMessage('Invalid category'),
  body('minimumOrderQuantity')
    .isInt({ min: 1 })
    .withMessage('MOQ must be at least 1'),
  body('stock.available')
    .isInt({ min: 0 })
    .withMessage('Available stock must be a non-negative integer')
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

    // Get vendor profile
    const vendor = await Vendor.findOne({ userId: req.user._id });
    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor profile not found'
      });
    }

    // Process uploaded images
    const images = [];
    if (req.files && req.files.length > 0) {
      req.files.forEach((file, index) => {
        images.push({
          url: file.path,
          publicId: file.filename,
          isPrimary: index === 0 // First image is primary
        });
      });
    }

    // Create product
    const productData = {
      ...req.body,
      vendorId: vendor._id,
      images: images
    };

    const product = new Product(productData);
    await product.save();

    res.status(201).json({
      success: true,
      message: 'Product added successfully',
      data: { product }
    });

  } catch (error) {
    console.error('Add product error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while adding product'
    });
  }
});

// @route   PUT /api/vendors/store/products/:productId
// @desc    Update product
// @access  Private (Vendors only - own products)
router.put('/store/products/:productId', [
  auth,
  authorize('vendor'),
  productUpload.array('images', 5), // Allow up to 5 images
  body('title')
    .optional()
    .trim()
    .isLength({ min: 3, max: 200 })
    .withMessage('Title must be between 3 and 200 characters'),
  body('description')
    .optional()
    .trim()
    .isLength({ min: 10, max: 2000 })
    .withMessage('Description must be between 10 and 2000 characters'),
  body('price.amount')
    .optional()
    .isFloat({ min: 0 })
    .withMessage('Price must be a positive number')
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

    // Get vendor profile
    const vendor = await Vendor.findOne({ userId: req.user._id });
    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor profile not found'
      });
    }

    // Process uploaded images if any
    const updateData = { ...req.body };
    if (req.files && req.files.length > 0) {
      const newImages = [];
      req.files.forEach((file, index) => {
        newImages.push({
          url: file.path,
          publicId: file.filename,
          isPrimary: index === 0 // First image is primary
        });
      });
      updateData.images = newImages;
    }

    // Find and update product
    const product = await Product.findOneAndUpdate(
      { _id: req.params.productId, vendorId: vendor._id },
      { $set: updateData },
      { new: true, runValidators: true }
    );

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found or you do not have permission to update it'
      });
    }

    res.json({
      success: true,
      message: 'Product updated successfully',
      data: { product }
    });

  } catch (error) {
    console.error('Update product error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while updating product'
    });
  }
});

// @route   DELETE /api/vendors/store/products/:productId
// @desc    Delete product
// @access  Private (Vendors only - own products)
router.delete('/store/products/:productId', [
  auth,
  authorize('vendor')
], async (req, res) => {
  try {
    // Get vendor profile
    const vendor = await Vendor.findOne({ userId: req.user._id });
    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor profile not found'
      });
    }

    // Find product
    const product = await Product.findOne({
      _id: req.params.productId,
      vendorId: vendor._id
    });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found or you do not have permission to delete it'
      });
    }

    // Delete product images from Cloudinary
    if (product.images && product.images.length > 0) {
      for (const image of product.images) {
        try {
          await deleteFromCloudinary(image.publicId);
        } catch (deleteError) {
          console.error('Error deleting product image:', deleteError);
        }
      }
    }

    // Soft delete by setting isActive to false
    product.isActive = false;
    await product.save();

    res.json({
      success: true,
      message: 'Product deleted successfully'
    });

  } catch (error) {
    console.error('Delete product error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while deleting product'
    });
  }
});

// @route   POST /api/vendors/store/products/:productId/images
// @desc    Upload product images
// @access  Private (Vendors only - own products)
router.post('/store/products/:productId/images', [
  auth,
  authorize('vendor'),
  productUpload.array('images', 5) // Max 5 images
], async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No image files provided'
      });
    }

    // Get vendor profile
    const vendor = await Vendor.findOne({ userId: req.user._id });
    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor profile not found'
      });
    }

    // Find product
    const product = await Product.findOne({
      _id: req.params.productId,
      vendorId: vendor._id
    });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found or you do not have permission to update it'
      });
    }

    // Add new images
    const newImages = req.files.map((file, index) => ({
      url: file.path,
      publicId: file.filename,
      isPrimary: product.images.length === 0 && index === 0 // First image is primary if no existing images
    }));

    product.images.push(...newImages);
    await product.save();

    res.json({
      success: true,
      message: 'Product images uploaded successfully',
      data: {
        images: newImages,
        totalImages: product.images.length
      }
    });

  } catch (error) {
    console.error('Upload product images error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while uploading product images'
    });
  }
});

// @route   POST /api/vendors/accept
// @desc    Accept vendor by entrepreneur (after mentor suggestion)
// @access  Private (Entrepreneurs only)
router.post('/accept', [
  auth,
  authorize('entrepreneur'),
  body('vendorId')
    .isMongoId()
    .withMessage('Valid vendor ID is required'),
  body('suggestionId')
    .optional()
    .isMongoId()
    .withMessage('Valid suggestion ID is required')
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

    const { vendorId, suggestionId, response } = req.body;

    // Find vendor
    const vendor = await Vendor.findOne({ userId: vendorId })
      .populate('userId', 'name email businessName');

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor not found'
      });
    }

    // Check if already accepted
    if (vendor.isAcceptedBy(req.user._id)) {
      return res.status(400).json({
        success: false,
        message: 'Vendor already accepted'
      });
    }

    // Accept vendor
    await vendor.acceptByEntrepreneur(req.user._id);

    // If this is from a suggestion, update the suggestion
    if (suggestionId) {
      const suggestion = await VendorSuggestion.findById(suggestionId);
      if (suggestion && suggestion.entrepreneurId.toString() === req.user._id.toString()) {
        await suggestion.accept(response);
      }
    }

    res.json({
      success: true,
      message: 'Vendor accepted successfully',
      data: { vendor }
    });

  } catch (error) {
    console.error('Accept vendor error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while accepting vendor'
    });
  }
});

// @route   POST /api/vendors/verify
// @desc    Upload verification documents
// @access  Private (Vendors only)
router.post('/verify', [
  auth,
  authorize('vendor'),
  verificationUpload.fields([
    { name: 'businessLicense', maxCount: 1 },
    { name: 'taxCertificate', maxCount: 1 },
    { name: 'bankStatement', maxCount: 1 }
  ])
], async (req, res) => {
  try {
    // Get vendor profile
    const vendor = await Vendor.findOne({ userId: req.user._id });
    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor profile not found'
      });
    }

    // Update verification documents
    const verificationDocuments = {};
    if (req.files.businessLicense) {
      verificationDocuments.businessLicense = req.files.businessLicense[0].path;
    }
    if (req.files.taxCertificate) {
      verificationDocuments.taxCertificate = req.files.taxCertificate[0].path;
    }
    if (req.files.bankStatement) {
      verificationDocuments.bankStatement = req.files.bankStatement[0].path;
    }

    vendor.verificationDocuments = {
      ...vendor.verificationDocuments,
      ...verificationDocuments
    };

    await vendor.save();

    res.json({
      success: true,
      message: 'Verification documents uploaded successfully',
      data: {
        verificationDocuments: vendor.verificationDocuments
      }
    });

  } catch (error) {
    console.error('Upload verification documents error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while uploading verification documents'
    });
  }
});

module.exports = router;
