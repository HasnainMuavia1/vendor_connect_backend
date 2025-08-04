const express = require('express');
const { body, query, validationResult } = require('express-validator');
const Review = require('../models/Review');
const Order = require('../models/Order');
const User = require('../models/User');
const Notification = require('../models/Notification');
const { auth, authorize } = require('../middleware/auth');
const { productUpload } = require('../config/cloudinary');

const router = express.Router();

// @route   POST /api/reviews
// @desc    Submit review for vendor
// @access  Private (Entrepreneurs only)
router.post('/', [
  auth,
  authorize('entrepreneur'),
  body('vendorId')
    .isMongoId()
    .withMessage('Valid vendor ID is required'),
  body('orderId')
    .isMongoId()
    .withMessage('Valid order ID is required'),
  body('rating')
    .isInt({ min: 1, max: 5 })
    .withMessage('Rating must be between 1 and 5'),
  body('reviewText')
    .trim()
    .isLength({ min: 10, max: 1000 })
    .withMessage('Review text must be between 10 and 1000 characters'),
  body('aspects.productQuality')
    .optional()
    .isInt({ min: 1, max: 5 })
    .withMessage('Product quality rating must be between 1 and 5'),
  body('aspects.communication')
    .optional()
    .isInt({ min: 1, max: 5 })
    .withMessage('Communication rating must be between 1 and 5'),
  body('aspects.delivery')
    .optional()
    .isInt({ min: 1, max: 5 })
    .withMessage('Delivery rating must be between 1 and 5'),
  body('aspects.pricing')
    .optional()
    .isInt({ min: 1, max: 5 })
    .withMessage('Pricing rating must be between 1 and 5')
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

    const { vendorId, orderId, rating, reviewText, aspects } = req.body;

    // Verify order exists and belongs to entrepreneur
    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (order.entrepreneurId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'You can only review orders you placed'
      });
    }

    if (order.vendorId.toString() !== vendorId) {
      return res.status(400).json({
        success: false,
        message: 'Vendor ID does not match order vendor'
      });
    }

    // Check if order is completed
    if (order.status !== 'completed') {
      return res.status(400).json({
        success: false,
        message: 'You can only review completed orders'
      });
    }

    // Check if review already exists
    const existingReview = await Review.findOne({
      vendorId,
      entrepreneurId: req.user._id,
      orderId
    });

    if (existingReview) {
      return res.status(400).json({
        success: false,
        message: 'You have already reviewed this order'
      });
    }

    // Create review
    const review = new Review({
      vendorId,
      entrepreneurId: req.user._id,
      orderId,
      rating,
      reviewText,
      aspects
    });

    await review.save();

    // Populate review details
    await review.populate([
      { path: 'entrepreneurId', select: 'name profileImage' },
      { path: 'orderId', select: 'orderNumber createdAt' }
    ]);

    // Create notification for vendor
    await Notification.createNotification(
      vendorId,
      'review_received',
      'New Review Received',
      `${req.user.name} left a ${rating}-star review for your service`,
      {
        reviewId: review._id,
        rating,
        orderId
      },
      `/reviews/${review._id}`,
      'medium'
    );

    res.status(201).json({
      success: true,
      message: 'Review submitted successfully',
      data: { review }
    });

  } catch (error) {
    console.error('Submit review error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while submitting review'
    });
  }
});

// @route   GET /api/reviews/vendor/:vendorId
// @desc    Get vendor reviews
// @access  Public
router.get('/vendor/:vendorId', [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 50 }),
  query('rating').optional().isInt({ min: 1, max: 5 }),
  query('sortBy').optional().isIn(['newest', 'oldest', 'highest', 'lowest', 'helpful'])
], async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      rating,
      sortBy = 'newest'
    } = req.query;

    // Build filter query
    const filter = { 
      vendorId: req.params.vendorId,
      status: 'active'
    };
    
    if (rating) {
      filter.rating = parseInt(rating);
    }

    // Build sort query
    let sort = { createdAt: -1 }; // Default: newest first
    switch (sortBy) {
      case 'oldest':
        sort = { createdAt: 1 };
        break;
      case 'highest':
        sort = { rating: -1, createdAt: -1 };
        break;
      case 'lowest':
        sort = { rating: 1, createdAt: -1 };
        break;
      case 'helpful':
        sort = { helpfulVotes: -1, createdAt: -1 };
        break;
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get reviews
    const reviews = await Review.find(filter)
      .populate('entrepreneurId', 'name profileImage')
      .populate('orderId', 'orderNumber createdAt')
      .sort(sort)
      .skip(skip)
      .limit(parseInt(limit));

    // Get total count for pagination
    const totalReviews = await Review.countDocuments(filter);

    // Get rating statistics
    const ratingStats = await Review.getVendorRatingStats(req.params.vendorId);

    res.json({
      success: true,
      data: {
        reviews,
        ratingStats,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalReviews / parseInt(limit)),
          totalReviews,
          hasNext: skip + reviews.length < totalReviews,
          hasPrev: parseInt(page) > 1
        }
      }
    });

  } catch (error) {
    console.error('Get vendor reviews error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching vendor reviews'
    });
  }
});

// @route   POST /api/reviews/:reviewId/images
// @desc    Upload review images
// @access  Private (Review author only)
router.post('/:reviewId/images', [
  auth,
  productUpload.array('images', 3) // Max 3 images per review
], async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No image files provided'
      });
    }

    // Find review and verify ownership
    const review = await Review.findById(req.params.reviewId);
    if (!review) {
      return res.status(404).json({
        success: false,
        message: 'Review not found'
      });
    }

    if (review.entrepreneurId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You can only add images to your own reviews.'
      });
    }

    // Add images to review
    const newImages = req.files.map(file => ({
      url: file.path,
      publicId: file.filename
    }));

    review.images.push(...newImages);
    await review.save();

    res.json({
      success: true,
      message: 'Review images uploaded successfully',
      data: {
        images: newImages,
        totalImages: review.images.length
      }
    });

  } catch (error) {
    console.error('Upload review images error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while uploading review images'
    });
  }
});

// @route   POST /api/reviews/:reviewId/response
// @desc    Vendor responds to review
// @access  Private (Vendors only - for their reviews)
router.post('/:reviewId/response', [
  auth,
  authorize('vendor'),
  body('responseText')
    .trim()
    .isLength({ min: 10, max: 500 })
    .withMessage('Response text must be between 10 and 500 characters')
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

    const { responseText } = req.body;

    // Find review and verify vendor ownership
    const review = await Review.findById(req.params.reviewId)
      .populate('entrepreneurId', 'name email');

    if (!review) {
      return res.status(404).json({
        success: false,
        message: 'Review not found'
      });
    }

    if (review.vendorId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You can only respond to reviews about your business.'
      });
    }

    if (review.vendorResponse && review.vendorResponse.text) {
      return res.status(400).json({
        success: false,
        message: 'You have already responded to this review'
      });
    }

    // Add vendor response
    await review.addVendorResponse(responseText);

    // Create notification for entrepreneur
    await Notification.createNotification(
      review.entrepreneurId._id,
      'review_received',
      'Vendor Responded to Your Review',
      `${req.user.name} responded to your review`,
      {
        reviewId: review._id,
        vendorId: req.user._id
      },
      `/reviews/${review._id}`,
      'low'
    );

    res.json({
      success: true,
      message: 'Response added successfully',
      data: { review }
    });

  } catch (error) {
    console.error('Add vendor response error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while adding vendor response'
    });
  }
});

// @route   POST /api/reviews/:reviewId/helpful
// @desc    Mark review as helpful
// @access  Private
router.post('/:reviewId/helpful', auth, async (req, res) => {
  try {
    const review = await Review.findById(req.params.reviewId);
    if (!review) {
      return res.status(404).json({
        success: false,
        message: 'Review not found'
      });
    }

    // Prevent users from marking their own reviews as helpful
    if (review.entrepreneurId.toString() === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'You cannot mark your own review as helpful'
      });
    }

    await review.addHelpfulVote();

    res.json({
      success: true,
      message: 'Review marked as helpful',
      data: {
        helpfulVotes: review.helpfulVotes
      }
    });

  } catch (error) {
    console.error('Mark review helpful error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while marking review as helpful'
    });
  }
});

// @route   POST /api/reviews/:reviewId/report
// @desc    Report inappropriate review
// @access  Private
router.post('/:reviewId/report', [
  auth,
  body('reason')
    .trim()
    .isLength({ min: 5, max: 200 })
    .withMessage('Report reason must be between 5 and 200 characters')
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

    const review = await Review.findById(req.params.reviewId);
    if (!review) {
      return res.status(404).json({
        success: false,
        message: 'Review not found'
      });
    }

    // Prevent users from reporting their own reviews
    if (review.entrepreneurId.toString() === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'You cannot report your own review'
      });
    }

    await review.reportReview(req.user._id, reason);

    res.json({
      success: true,
      message: 'Review reported successfully. Our team will review it shortly.'
    });

  } catch (error) {
    console.error('Report review error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while reporting review'
    });
  }
});

// @route   GET /api/reviews/my-reviews
// @desc    Get current user's reviews
// @access  Private (Entrepreneurs only)
router.get('/my-reviews', [
  auth,
  authorize('entrepreneur'),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 50 })
], async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get user's reviews
    const reviews = await Review.find({ 
      entrepreneurId: req.user._id 
    })
    .populate('vendorId', 'name businessName profileImage')
    .populate('orderId', 'orderNumber createdAt totalAmount')
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(parseInt(limit));

    // Get total count for pagination
    const totalReviews = await Review.countDocuments({ 
      entrepreneurId: req.user._id 
    });

    res.json({
      success: true,
      data: {
        reviews,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalReviews / parseInt(limit)),
          totalReviews,
          hasNext: skip + reviews.length < totalReviews,
          hasPrev: parseInt(page) > 1
        }
      }
    });

  } catch (error) {
    console.error('Get my reviews error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching your reviews'
    });
  }
});

// @route   GET /api/reviews/stats/:vendorId
// @desc    Get vendor rating statistics
// @access  Public
router.get('/stats/:vendorId', async (req, res) => {
  try {
    const stats = await Review.getVendorRatingStats(req.params.vendorId);

    res.json({
      success: true,
      data: { stats }
    });

  } catch (error) {
    console.error('Get vendor rating stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching rating statistics'
    });
  }
});

module.exports = router;
