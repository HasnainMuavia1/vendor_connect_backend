const express = require('express');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const Vendor = require('../models/Vendor');
const Mentor = require('../models/Mentor');
const { auth, authorize, ownerOrAdmin } = require('../middleware/auth');
const { profileUpload, deleteFromCloudinary } = require('../config/cloudinary');

const router = express.Router();

// @route   GET /api/users/profile
// @desc    Get current user profile
// @access  Private
router.get('/profile', auth, async (req, res) => {
  try {
    let userProfile = req.user.toObject();

    // Get role-specific data
    if (req.user.role === 'vendor') {
      const vendor = await Vendor.findOne({ userId: req.user._id })
        .populate('acceptedByEntrepreneurs.entrepreneurId', 'name email businessName');
      userProfile.vendorProfile = vendor;
    } else if (req.user.role === 'mentor') {
      const mentor = await Mentor.findOne({ userId: req.user._id });
      userProfile.mentorProfile = mentor;
    }

    res.json({
      success: true,
      data: { user: userProfile }
    });

  } catch (error) {
    console.error('Get profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching profile'
    });
  }
});

// @route   PUT /api/users/profile
// @desc    Update user profile
// @access  Private
router.put('/profile', [
  auth,
  body('name')
    .optional()
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('Name must be between 2 and 100 characters'),
  body('businessName')
    .optional()
    .trim()
    .isLength({ max: 200 })
    .withMessage('Business name cannot exceed 200 characters'),
  body('contact.phone')
    .optional()
    .matches(/^[\+]?[1-9][\d]{0,15}$/)
    .withMessage('Please provide a valid phone number'),
  body('location.city')
    .optional()
    .trim()
    .isLength({ max: 100 })
    .withMessage('City name cannot exceed 100 characters'),
  body('cnic')
    .optional()
    .matches(/^\d{5}-\d{7}-\d{1}$/)
    .withMessage('Please enter a valid CNIC format (12345-1234567-1)')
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

    const allowedUpdates = ['name', 'businessName', 'contact', 'location', 'cnic'];
    const updates = {};

    // Filter allowed updates
    Object.keys(req.body).forEach(key => {
      if (allowedUpdates.includes(key)) {
        updates[key] = req.body[key];
      }
    });

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { $set: updates },
      { new: true, runValidators: true }
    ).select('-passwordHash');

    res.json({
      success: true,
      message: 'Profile updated successfully',
      data: { user }
    });

  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while updating profile'
    });
  }
});

// @route   POST /api/users/profile/image
// @desc    Upload profile image
// @access  Private
router.post('/profile/image', auth, profileUpload.single('profileImage'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No image file provided'
      });
    }

    const user = await User.findById(req.user._id);

    // Delete old profile image if exists
    if (user.profileImage) {
      try {
        // Extract public_id from Cloudinary URL
        const urlParts = user.profileImage.split('/');
        const publicIdWithExtension = urlParts[urlParts.length - 1];
        const publicId = `vendorsconnect/profiles/${publicIdWithExtension.split('.')[0]}`;
        await deleteFromCloudinary(publicId);
      } catch (deleteError) {
        console.error('Error deleting old profile image:', deleteError);
      }
    }

    // Update user with new profile image URL
    user.profileImage = req.file.path;
    await user.save();

    res.json({
      success: true,
      message: 'Profile image uploaded successfully',
      data: {
        profileImage: req.file.path,
        publicId: req.file.filename
      }
    });

  } catch (error) {
    console.error('Profile image upload error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while uploading profile image'
    });
  }
});

// @route   DELETE /api/users/profile/image
// @desc    Delete profile image
// @access  Private
router.delete('/profile/image', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);

    if (!user.profileImage) {
      return res.status(400).json({
        success: false,
        message: 'No profile image to delete'
      });
    }

    // Delete from Cloudinary
    try {
      const urlParts = user.profileImage.split('/');
      const publicIdWithExtension = urlParts[urlParts.length - 1];
      const publicId = `vendorsconnect/profiles/${publicIdWithExtension.split('.')[0]}`;
      await deleteFromCloudinary(publicId);
    } catch (deleteError) {
      console.error('Error deleting from Cloudinary:', deleteError);
    }

    // Remove from user record
    user.profileImage = null;
    await user.save();

    res.json({
      success: true,
      message: 'Profile image deleted successfully'
    });

  } catch (error) {
    console.error('Delete profile image error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while deleting profile image'
    });
  }
});

// @route   GET /api/users/:userId
// @desc    Get user profile by ID (public info only)
// @access  Public
router.get('/:userId', async (req, res) => {
  try {
    const user = await User.findById(req.params.userId)
      .select('name email role businessName profileImage location createdAt')
      .lean();

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Get role-specific public data
    let roleProfile = null;
    if (user.role === 'vendor') {
      roleProfile = await Vendor.findOne({ userId: user._id })
        .select('industry verified rating businessDetails')
        .lean();
    } else if (user.role === 'mentor') {
      roleProfile = await Mentor.findOne({ userId: user._id })
        .select('expertiseAreas experienceYears rating verificationStatus')
        .lean();
    }

    res.json({
      success: true,
      data: {
        user: {
          ...user,
          roleProfile
        }
      }
    });

  } catch (error) {
    console.error('Get user by ID error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching user'
    });
  }
});

// @route   PUT /api/users/vendor-profile
// @desc    Update vendor-specific profile
// @access  Private (Vendors only)
router.put('/vendor-profile', [
  auth,
  authorize('vendor'),
  body('industry')
    .optional()
    .isIn([
      'textiles', 'electronics', 'food_beverage', 'automotive', 'construction',
      'chemicals', 'pharmaceuticals', 'agriculture', 'machinery', 'furniture',
      'leather', 'jewelry', 'handicrafts', 'sports_goods', 'packaging',
      'printing', 'plastics', 'metals', 'ceramics', 'other'
    ])
    .withMessage('Invalid industry'),
  body('minimumOrderQuantity')
    .optional()
    .isInt({ min: 1 })
    .withMessage('MOQ must be at least 1'),
  body('businessDetails.establishedYear')
    .optional()
    .isInt({ min: 1900, max: new Date().getFullYear() })
    .withMessage('Invalid established year')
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

    const allowedUpdates = [
      'industry', 'minimumOrderQuantity', 'paymentTerms', 'shippingOptions',
      'businessDetails'
    ];
    const updates = {};

    // Filter allowed updates
    Object.keys(req.body).forEach(key => {
      if (allowedUpdates.includes(key)) {
        updates[key] = req.body[key];
      }
    });

    const vendor = await Vendor.findOneAndUpdate(
      { userId: req.user._id },
      { $set: updates },
      { new: true, runValidators: true }
    ).populate('userId', 'name email businessName');

    if (!vendor) {
      return res.status(404).json({
        success: false,
        message: 'Vendor profile not found'
      });
    }

    res.json({
      success: true,
      message: 'Vendor profile updated successfully',
      data: { vendor }
    });

  } catch (error) {
    console.error('Update vendor profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while updating vendor profile'
    });
  }
});

// @route   PUT /api/users/mentor-profile
// @desc    Update mentor-specific profile
// @access  Private (Mentors only)
router.put('/mentor-profile', [
  auth,
  authorize('mentor'),
  body('expertiseAreas')
    .optional()
    .isArray()
    .withMessage('Expertise areas must be an array'),
  body('experienceYears')
    .optional()
    .isInt({ min: 1 })
    .withMessage('Experience years must be at least 1'),
  body('availability.maxEntrepreneurs')
    .optional()
    .isInt({ min: 1, max: 50 })
    .withMessage('Max entrepreneurs must be between 1 and 50')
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

    const allowedUpdates = [
      'expertiseAreas', 'experienceYears', 'qualifications', 'professionalBackground',
      'availability', 'mentorshipAreas', 'languages'
    ];
    const updates = {};

    // Filter allowed updates
    Object.keys(req.body).forEach(key => {
      if (allowedUpdates.includes(key)) {
        updates[key] = req.body[key];
      }
    });

    const mentor = await Mentor.findOneAndUpdate(
      { userId: req.user._id },
      { $set: updates },
      { new: true, runValidators: true }
    ).populate('userId', 'name email businessName');

    if (!mentor) {
      return res.status(404).json({
        success: false,
        message: 'Mentor profile not found'
      });
    }

    res.json({
      success: true,
      message: 'Mentor profile updated successfully',
      data: { mentor }
    });

  } catch (error) {
    console.error('Update mentor profile error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while updating mentor profile'
    });
  }
});

module.exports = router;
