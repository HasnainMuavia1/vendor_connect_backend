const mongoose = require('mongoose');

const mentorSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  expertiseAreas: [{
    type: String,
    required: true,
    enum: [
      'textiles', 'electronics', 'food_beverage', 'automotive', 'construction',
      'chemicals', 'pharmaceuticals', 'agriculture', 'machinery', 'furniture',
      'leather', 'jewelry', 'handicrafts', 'sports_goods', 'packaging',
      'printing', 'plastics', 'metals', 'ceramics', 'business_development',
      'marketing', 'finance', 'operations', 'supply_chain', 'quality_control',
      'export_import', 'legal_compliance', 'other'
    ]
  }],
  experienceYears: {
    type: Number,
    required: [true, 'Experience years is required'],
    min: [1, 'Experience must be at least 1 year']
  },
  qualifications: [{
    degree: {
      type: String,
      required: true
    },
    institution: {
      type: String,
      required: true
    },
    year: {
      type: Number,
      required: true
    },
    field: String
  }],
  professionalBackground: {
    currentPosition: String,
    currentCompany: String,
    previousExperience: [{
      position: String,
      company: String,
      duration: String,
      description: String
    }]
  },
  mentorshipStats: {
    totalEntrepreneurs: {
      type: Number,
      default: 0
    },
    successfulConnections: {
      type: Number,
      default: 0
    },
    totalSuggestions: {
      type: Number,
      default: 0
    },
    acceptedSuggestions: {
      type: Number,
      default: 0
    }
  },
  rating: {
    average: {
      type: Number,
      default: 0,
      min: 0,
      max: 5
    },
    count: {
      type: Number,
      default: 0
    }
  },
  availability: {
    isAvailable: {
      type: Boolean,
      default: true
    },
    maxEntrepreneurs: {
      type: Number,
      default: 10
    },
    preferredCommunication: [{
      type: String,
      enum: ['chat', 'video_call', 'phone_call', 'email'],
      default: ['chat']
    }]
  },
  verificationStatus: {
    type: String,
    enum: ['pending', 'verified', 'rejected'],
    default: 'pending'
  },
  verificationDocuments: {
    resume: {
      type: String, // Cloudinary URL
      default: null
    },
    certifications: [{
      name: String,
      url: String // Cloudinary URL
    }],
    linkedinProfile: String,
    portfolioUrl: String
  },
  mentorshipAreas: [{
    type: String,
    enum: [
      'business_planning', 'market_research', 'vendor_selection', 'negotiation',
      'quality_assurance', 'supply_chain_management', 'financial_planning',
      'marketing_strategy', 'export_procedures', 'legal_compliance',
      'technology_adoption', 'scaling_business', 'risk_management'
    ]
  }],
  languages: [{
    type: String,
    enum: ['english', 'urdu', 'punjabi', 'sindhi', 'pashto', 'balochi', 'other']
  }],
  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true
});

// Indexes for better query performance
mentorSchema.index({ userId: 1 });
mentorSchema.index({ expertiseAreas: 1 });
mentorSchema.index({ experienceYears: -1 });
mentorSchema.index({ verificationStatus: 1 });
mentorSchema.index({ 'availability.isAvailable': 1 });
mentorSchema.index({ 'rating.average': -1 });

// Virtual for getting user details
mentorSchema.virtual('user', {
  ref: 'User',
  localField: 'userId',
  foreignField: '_id',
  justOne: true
});

// Method to check if mentor can take more entrepreneurs
mentorSchema.methods.canTakeMoreEntrepreneurs = function() {
  return this.availability.isAvailable && 
         this.mentorshipStats.totalEntrepreneurs < this.availability.maxEntrepreneurs;
};

// Method to add entrepreneur
mentorSchema.methods.addEntrepreneur = function() {
  this.mentorshipStats.totalEntrepreneurs += 1;
  return this.save();
};

// Method to update rating
mentorSchema.methods.updateRating = function(newRating) {
  const totalRating = (this.rating.average * this.rating.count) + newRating;
  this.rating.count += 1;
  this.rating.average = totalRating / this.rating.count;
  return this.save();
};

// Method to record successful suggestion
mentorSchema.methods.recordSuggestion = function(accepted = false) {
  this.mentorshipStats.totalSuggestions += 1;
  if (accepted) {
    this.mentorshipStats.acceptedSuggestions += 1;
    this.mentorshipStats.successfulConnections += 1;
  }
  return this.save();
};

// Static method to find available mentors
mentorSchema.statics.findAvailable = function() {
  return this.find({
    'availability.isAvailable': true,
    verificationStatus: 'verified',
    isActive: true
  }).populate('userId', 'name email contact location businessName');
};

// Static method to find by expertise
mentorSchema.statics.findByExpertise = function(expertise) {
  return this.find({
    expertiseAreas: { $in: [expertise] },
    'availability.isAvailable': true,
    verificationStatus: 'verified',
    isActive: true
  }).populate('userId', 'name email contact location businessName');
};

// Method to get success rate
mentorSchema.methods.getSuccessRate = function() {
  if (this.mentorshipStats.totalSuggestions === 0) return 0;
  return (this.mentorshipStats.acceptedSuggestions / this.mentorshipStats.totalSuggestions) * 100;
};

module.exports = mongoose.model('Mentor', mentorSchema);
