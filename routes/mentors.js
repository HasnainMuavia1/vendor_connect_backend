const express = require('express');
const { body, query, validationResult } = require('express-validator');
const User = require('../models/User');
const Mentor = require('../models/Mentor');
const Vendor = require('../models/Vendor');
const VendorSuggestion = require('../models/VendorSuggestion');
const Product = require('../models/Product');
const Notification = require('../models/Notification');
const { auth, authorize } = require('../middleware/auth');

const router = express.Router();

// @route   GET /api/mentors
// @desc    Get list of mentors with filters
// @access  Public
router.get('/', [
  query('expertise').optional().isString(),
  query('experience').optional().isInt({ min: 1 }),
  query('available').optional().isBoolean(),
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
      expertise,
      experience,
      available,
      page = 1,
      limit = 20
    } = req.query;

    // Build filter query
    const filter = {
      verificationStatus: 'verified',
      isActive: true
    };

    if (expertise) {
      filter.expertiseAreas = { $in: [expertise] };
    }
    if (experience) {
      filter.experienceYears = { $gte: parseInt(experience) };
    }
    if (available !== undefined) {
      filter['availability.isAvailable'] = available === 'true';
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get mentors with user details
    const mentors = await Mentor.find(filter)
      .populate('userId', 'name email businessName location profileImage')
      .skip(skip)
      .limit(parseInt(limit))
      .sort({ 'rating.average': -1, experienceYears: -1 });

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

// @route   POST /api/mentors/suggest-vendor
// @desc    Mentor suggests vendor to entrepreneur
// @access  Private (Mentors only)
router.post('/suggest-vendor', [
  auth,
  authorize('mentor'),
  body('entrepreneurId')
    .isMongoId()
    .withMessage('Valid entrepreneur ID is required'),
  body('vendorId')
    .isMongoId()
    .withMessage('Valid vendor ID is required'),
  body('reason')
    .trim()
    .isLength({ min: 10, max: 500 })
    .withMessage('Reason must be between 10 and 500 characters'),
  body('suggestedProducts')
    .optional()
    .isArray()
    .withMessage('Suggested products must be an array')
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

    const { entrepreneurId, vendorId, reason, suggestedProducts } = req.body;

    // Verify mentor profile
    const mentor = await Mentor.findOne({ userId: req.user._id });
    if (!mentor) {
      return res.status(404).json({
        success: false,
        message: 'Mentor profile not found'
      });
    }

    // Verify entrepreneur exists
    const entrepreneur = await User.findById(entrepreneurId);
    if (!entrepreneur || entrepreneur.role !== 'entrepreneur') {
      return res.status(404).json({
        success: false,
        message: 'Entrepreneur not found'
      });
    }

    // Verify vendor exists
    const vendor = await User.findById(vendorId);
    if (!vendor || vendor.role !== 'vendor') {
      return res.status(404).json({
        success: false,
        message: 'Vendor not found'
      });
    }

    // Check if suggestion already exists and is pending
    const existingSuggestion = await VendorSuggestion.findOne({
      mentorId: req.user._id,
      entrepreneurId,
      vendorId,
      status: 'pending'
    });

    if (existingSuggestion) {
      return res.status(400).json({
        success: false,
        message: 'You have already suggested this vendor to this entrepreneur'
      });
    }

    // Validate suggested products if provided
    let validatedProducts = [];
    if (suggestedProducts && suggestedProducts.length > 0) {
      const vendorProfile = await Vendor.findOne({ userId: vendorId });
      const products = await Product.find({
        _id: { $in: suggestedProducts.map(p => p.productId) },
        vendorId: vendorProfile._id,
        isActive: true
      });

      validatedProducts = suggestedProducts.filter(sp => 
        products.some(p => p._id.toString() === sp.productId)
      );
    }

    // Create vendor suggestion
    const suggestion = new VendorSuggestion({
      mentorId: req.user._id,
      entrepreneurId,
      vendorId,
      reason,
      suggestedProducts: validatedProducts
    });

    await suggestion.save();

    // Create notification for entrepreneur
    await Notification.createNotification(
      entrepreneurId,
      'vendor_suggestion',
      'New Vendor Suggestion',
      `${req.user.name} has suggested a vendor for your business`,
      {
        suggestionId: suggestion._id,
        mentorId: req.user._id,
        vendorId
      },
      `/suggestions/${suggestion._id}`,
      'high'
    );

    // Populate suggestion for response
    await suggestion.populate([
      { path: 'entrepreneurId', select: 'name email businessName' },
      { path: 'vendorId', select: 'name email businessName' },
      { path: 'suggestedProducts.productId', select: 'title price images' }
    ]);

    res.status(201).json({
      success: true,
      message: 'Vendor suggestion sent successfully',
      data: { suggestion }
    });

  } catch (error) {
    console.error('Suggest vendor error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while suggesting vendor'
    });
  }
});

// @route   GET /api/mentors/suggestions
// @desc    Get mentor's suggestions
// @access  Private (Mentors only)
router.get('/suggestions', [
  auth,
  authorize('mentor'),
  query('status').optional().isIn(['pending', 'accepted', 'rejected', 'expired']),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 50 })
], async (req, res) => {
  try {
    const {
      status,
      page = 1,
      limit = 20
    } = req.query;

    const filter = { mentorId: req.user._id };
    if (status) filter.status = status;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const suggestions = await VendorSuggestion.find(filter)
      .populate('entrepreneurId', 'name email businessName')
      .populate('vendorId', 'name email businessName')
      .populate('suggestedProducts.productId', 'title price images')
      .skip(skip)
      .limit(parseInt(limit))
      .sort({ createdAt: -1 });

    const totalSuggestions = await VendorSuggestion.countDocuments(filter);

    res.json({
      success: true,
      data: {
        suggestions,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalSuggestions / parseInt(limit)),
          totalSuggestions,
          hasNext: skip + suggestions.length < totalSuggestions,
          hasPrev: parseInt(page) > 1
        }
      }
    });

  } catch (error) {
    console.error('Get mentor suggestions error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching suggestions'
    });
  }
});

// @route   POST /api/mentors/connect
// @desc    Entrepreneur requests mentor connection
// @access  Private (Entrepreneurs only)
router.post('/connect', [
  auth,
  authorize('entrepreneur'),
  body('mentorId')
    .isMongoId()
    .withMessage('Valid mentor ID is required'),
  body('message')
    .optional()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Message cannot exceed 500 characters')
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

    const { mentorId, message } = req.body;

    // Verify mentor exists and is available
    const mentor = await Mentor.findOne({ 
      userId: mentorId,
      verificationStatus: 'verified',
      isActive: true
    }).populate('userId', 'name email');

    if (!mentor) {
      return res.status(404).json({
        success: false,
        message: 'Mentor not found or not available'
      });
    }

    // Check if mentor can take more entrepreneurs
    if (!mentor.canTakeMoreEntrepreneurs()) {
      return res.status(400).json({
        success: false,
        message: 'Mentor is currently at capacity'
      });
    }

    // Create notification for mentor
    await Notification.createNotification(
      mentorId,
      'mentor_request',
      'New Mentorship Request',
      `${req.user.name} wants to connect with you as a mentor`,
      {
        entrepreneurId: req.user._id,
        message
      },
      `/mentor/requests`,
      'high'
    );

    // Add entrepreneur to mentor's count (this would be confirmed later)
    await mentor.addEntrepreneur();

    res.json({
      success: true,
      message: 'Connection request sent successfully',
      data: {
        mentor: {
          id: mentor.userId._id,
          name: mentor.userId.name,
          email: mentor.userId.email,
          expertiseAreas: mentor.expertiseAreas,
          experienceYears: mentor.experienceYears
        }
      }
    });

  } catch (error) {
    console.error('Connect to mentor error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while connecting to mentor'
    });
  }
});

// @route   GET /api/mentors/dashboard
// @desc    Get mentor dashboard data
// @access  Private (Mentors only)
router.get('/dashboard', auth, authorize('mentor'), async (req, res) => {
  try {
    const mentor = await Mentor.findOne({ userId: req.user._id })
      .populate('userId', 'name email businessName');

    if (!mentor) {
      return res.status(404).json({
        success: false,
        message: 'Mentor profile not found'
      });
    }

    // Get recent suggestions
    const recentSuggestions = await VendorSuggestion.find({ mentorId: req.user._id })
      .populate('entrepreneurId', 'name businessName')
      .populate('vendorId', 'name businessName')
      .sort({ createdAt: -1 })
      .limit(5);

    // Get statistics
    const stats = {
      totalSuggestions: mentor.mentorshipStats.totalSuggestions,
      acceptedSuggestions: mentor.mentorshipStats.acceptedSuggestions,
      successRate: mentor.getSuccessRate(),
      totalEntrepreneurs: mentor.mentorshipStats.totalEntrepreneurs,
      rating: mentor.rating.average,
      reviewCount: mentor.rating.count
    };

    res.json({
      success: true,
      data: {
        mentor,
        recentSuggestions,
        stats
      }
    });

  } catch (error) {
    console.error('Get mentor dashboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching mentor dashboard'
    });
  }
});

// @route   GET /api/mentors/entrepreneurs/:entrepreneurId/suggestions
// @desc    Get pending suggestions for entrepreneur
// @access  Private (Entrepreneurs only)
router.get('/entrepreneurs/:entrepreneurId/suggestions', [
  auth,
  authorize('entrepreneur'),
  query('status').optional().isIn(['pending', 'accepted', 'rejected', 'expired'])
], async (req, res) => {
  try {
    // Verify entrepreneur can access their own suggestions
    if (req.params.entrepreneurId !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    const { status = 'pending' } = req.query;

    const suggestions = await VendorSuggestion.find({
      entrepreneurId: req.params.entrepreneurId,
      status,
      ...(status === 'pending' && { expiresAt: { $gt: new Date() } })
    })
    .populate('mentorId', 'name email')
    .populate('vendorId', 'name email businessName')
    .populate('suggestedProducts.productId', 'title price images')
    .sort({ createdAt: -1 });

    res.json({
      success: true,
      data: { suggestions }
    });

  } catch (error) {
    console.error('Get entrepreneur suggestions error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching suggestions'
    });
  }
});

// @route   POST /api/mentors/suggestions/:suggestionId/respond
// @desc    Entrepreneur responds to vendor suggestion
// @access  Private (Entrepreneurs only)
router.post('/suggestions/:suggestionId/respond', [
  auth,
  authorize('entrepreneur'),
  body('action')
    .isIn(['accept', 'reject'])
    .withMessage('Action must be accept or reject'),
  body('message')
    .optional()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Message cannot exceed 500 characters')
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

    const { action, message } = req.body;

    const suggestion = await VendorSuggestion.findById(req.params.suggestionId)
      .populate('mentorId', 'name email')
      .populate('vendorId', 'name email businessName');

    if (!suggestion) {
      return res.status(404).json({
        success: false,
        message: 'Suggestion not found'
      });
    }

    // Verify entrepreneur owns this suggestion
    if (suggestion.entrepreneurId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Respond to suggestion
    if (action === 'accept') {
      await suggestion.accept(message);
      
      // Create notification for mentor
      await Notification.createNotification(
        suggestion.mentorId._id,
        'vendor_acceptance',
        'Suggestion Accepted',
        `${req.user.name} accepted your vendor suggestion`,
        { suggestionId: suggestion._id }
      );
    } else {
      await suggestion.reject(message);
      
      // Create notification for mentor
      await Notification.createNotification(
        suggestion.mentorId._id,
        'vendor_suggestion',
        'Suggestion Rejected',
        `${req.user.name} rejected your vendor suggestion`,
        { suggestionId: suggestion._id }
      );
    }

    res.json({
      success: true,
      message: `Suggestion ${action}ed successfully`,
      data: { suggestion }
    });

  } catch (error) {
    console.error('Respond to suggestion error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while responding to suggestion'
    });
  }
});

// @route   GET /api/mentors/dashboard
// @desc    Get mentor dashboard data
// @access  Private (Mentors only)
router.get('/dashboard', [
  auth,
  authorize('mentor')
], async (req, res) => {
  try {
    // Get mentor profile
    const mentor = await Mentor.findOne({ userId: req.user._id })
      .populate('userId', 'name email businessName profileImage');

    if (!mentor) {
      return res.status(404).json({
        success: false,
        message: 'Mentor profile not found'
      });
    }

    // Get recent suggestions made by this mentor
    const recentSuggestions = await VendorSuggestion.find({ mentorId: req.user._id })
      .populate('entrepreneurId', 'name email businessName')
      .populate('vendorId', 'name email businessName')
      .sort({ createdAt: -1 })
      .limit(5);

    // Calculate stats
    const totalSuggestions = await VendorSuggestion.countDocuments({ mentorId: req.user._id });
    const acceptedSuggestions = await VendorSuggestion.countDocuments({ 
      mentorId: req.user._id, 
      status: 'accepted' 
    });
    const totalMentees = await VendorSuggestion.distinct('entrepreneurId', { mentorId: req.user._id }).length;
    
    const successRate = totalSuggestions > 0 ? Math.round((acceptedSuggestions / totalSuggestions) * 100) : 0;

    const stats = {
      totalMentees,
      suggestionsMade: totalSuggestions,
      successRate,
      expertiseAreas: mentor.expertiseAreas ? mentor.expertiseAreas.length : 0
    };

    res.json({
      success: true,
      data: {
        mentor,
        recentSuggestions,
        stats
      }
    });

  } catch (error) {
    console.error('Get mentor dashboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching mentor dashboard'
    });
  }
});

module.exports = router;
