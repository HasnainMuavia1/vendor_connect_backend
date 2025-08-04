const mongoose = require('mongoose');

const vendorSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  industry: {
    type: String,
    required: [true, 'Industry is required'],
    trim: true,
    enum: [
      'textiles', 'electronics', 'food_beverage', 'automotive', 'construction',
      'chemicals', 'pharmaceuticals', 'agriculture', 'machinery', 'furniture',
      'leather', 'jewelry', 'handicrafts', 'sports_goods', 'packaging',
      'printing', 'plastics', 'metals', 'ceramics', 'other'
    ]
  },
  verified: {
    type: Boolean,
    default: false
  },
  verificationDocuments: {
    businessLicense: {
      type: String, // Cloudinary URL
      default: null
    },
    taxCertificate: {
      type: String, // Cloudinary URL
      default: null
    },
    bankStatement: {
      type: String, // Cloudinary URL
      default: null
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
  businessDetails: {
    establishedYear: {
      type: Number,
      min: 1900,
      max: new Date().getFullYear()
    },
    employeeCount: {
      type: String,
      enum: ['1-10', '11-50', '51-200', '201-500', '500+']
    },
    annualTurnover: {
      type: String,
      enum: ['under_1m', '1m_5m', '5m_10m', '10m_50m', '50m_plus']
    },
    exportExperience: {
      type: Boolean,
      default: false
    },
    certifications: [{
      name: String,
      issuedBy: String,
      validUntil: Date,
      documentUrl: String // Cloudinary URL
    }]
  },
  minimumOrderQuantity: {
    type: Number,
    default: 1
  },
  paymentTerms: {
    type: [String],
    enum: ['cash_on_delivery', 'advance_payment', 'credit_30_days', 'credit_60_days', 'letter_of_credit'],
    default: ['cash_on_delivery']
  },
  shippingOptions: {
    domestic: {
      type: Boolean,
      default: true
    },
    international: {
      type: Boolean,
      default: false
    },
    freeShippingThreshold: {
      type: Number,
      default: 0
    }
  },
  acceptedByEntrepreneurs: [{
    entrepreneurId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    acceptedAt: {
      type: Date,
      default: Date.now
    }
  }],
  totalOrders: {
    type: Number,
    default: 0
  },
  totalRevenue: {
    type: Number,
    default: 0
  }
}, {
  timestamps: true
});

// Indexes for better query performance
vendorSchema.index({ userId: 1 });
vendorSchema.index({ industry: 1 });
vendorSchema.index({ verified: 1 });
vendorSchema.index({ 'rating.average': -1 });
vendorSchema.index({ 'acceptedByEntrepreneurs.entrepreneurId': 1 });

// Virtual for getting user details
vendorSchema.virtual('user', {
  ref: 'User',
  localField: 'userId',
  foreignField: '_id',
  justOne: true
});

// Method to check if vendor is accepted by entrepreneur
vendorSchema.methods.isAcceptedBy = function(entrepreneurId) {
  return this.acceptedByEntrepreneurs.some(
    acceptance => acceptance.entrepreneurId.toString() === entrepreneurId.toString()
  );
};

// Method to accept vendor by entrepreneur
vendorSchema.methods.acceptByEntrepreneur = function(entrepreneurId) {
  if (!this.isAcceptedBy(entrepreneurId)) {
    this.acceptedByEntrepreneurs.push({
      entrepreneurId,
      acceptedAt: new Date()
    });
  }
  return this.save();
};

// Method to update rating
vendorSchema.methods.updateRating = function(newRating) {
  const totalRating = (this.rating.average * this.rating.count) + newRating;
  this.rating.count += 1;
  this.rating.average = totalRating / this.rating.count;
  return this.save();
};

// Static method to find verified vendors
vendorSchema.statics.findVerified = function() {
  return this.find({ verified: true }).populate('userId', 'name email contact location businessName');
};

// Static method to find by industry
vendorSchema.statics.findByIndustry = function(industry) {
  return this.find({ industry, verified: true }).populate('userId', 'name email contact location businessName');
};

module.exports = mongoose.model('Vendor', vendorSchema);
