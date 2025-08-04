const mongoose = require('mongoose');

const vendorSuggestionSchema = new mongoose.Schema({
  mentorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  entrepreneurId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  vendorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  status: {
    type: String,
    enum: ['pending', 'accepted', 'rejected', 'expired'],
    default: 'pending'
  },
  reason: {
    type: String,
    required: [true, 'Reason for suggestion is required'],
    maxlength: [500, 'Reason cannot exceed 500 characters']
  },
  suggestedProducts: [{
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product'
    },
    reason: String
  }],
  entrepreneurResponse: {
    message: String,
    respondedAt: Date
  },
  vendorResponse: {
    message: String,
    respondedAt: Date
  },
  expiresAt: {
    type: Date,
    default: function() {
      return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days from now
    }
  },
  acceptedAt: Date,
  rejectedAt: Date,
  chatId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Chat'
  }
}, {
  timestamps: true
});

// Indexes for better query performance
vendorSuggestionSchema.index({ mentorId: 1 });
vendorSuggestionSchema.index({ entrepreneurId: 1 });
vendorSuggestionSchema.index({ vendorId: 1 });
vendorSuggestionSchema.index({ status: 1 });
vendorSuggestionSchema.index({ expiresAt: 1 });

// Virtual for getting mentor details
vendorSuggestionSchema.virtual('mentor', {
  ref: 'User',
  localField: 'mentorId',
  foreignField: '_id',
  justOne: true
});

// Virtual for getting entrepreneur details
vendorSuggestionSchema.virtual('entrepreneur', {
  ref: 'User',
  localField: 'entrepreneurId',
  foreignField: '_id',
  justOne: true
});

// Virtual for getting vendor details
vendorSuggestionSchema.virtual('vendor', {
  ref: 'User',
  localField: 'vendorId',
  foreignField: '_id',
  justOne: true
});

// Method to accept suggestion
vendorSuggestionSchema.methods.accept = async function(entrepreneurResponse = '') {
  if (this.status !== 'pending') {
    throw new Error('Suggestion is no longer pending');
  }
  
  if (this.expiresAt < new Date()) {
    this.status = 'expired';
    await this.save();
    throw new Error('Suggestion has expired');
  }
  
  this.status = 'accepted';
  this.acceptedAt = new Date();
  this.entrepreneurResponse = {
    message: entrepreneurResponse,
    respondedAt: new Date()
  };
  
  // Add vendor to entrepreneur's accepted vendors
  const Vendor = mongoose.model('Vendor');
  const vendor = await Vendor.findOne({ userId: this.vendorId });
  if (vendor) {
    await vendor.acceptByEntrepreneur(this.entrepreneurId);
  }
  
  // Update mentor stats
  const Mentor = mongoose.model('Mentor');
  const mentor = await Mentor.findOne({ userId: this.mentorId });
  if (mentor) {
    await mentor.recordSuggestion(true);
  }
  
  return this.save();
};

// Method to reject suggestion
vendorSuggestionSchema.methods.reject = async function(entrepreneurResponse = '') {
  if (this.status !== 'pending') {
    throw new Error('Suggestion is no longer pending');
  }
  
  this.status = 'rejected';
  this.rejectedAt = new Date();
  this.entrepreneurResponse = {
    message: entrepreneurResponse,
    respondedAt: new Date()
  };
  
  // Update mentor stats
  const Mentor = mongoose.model('Mentor');
  const mentor = await Mentor.findOne({ userId: this.mentorId });
  if (mentor) {
    await mentor.recordSuggestion(false);
  }
  
  return this.save();
};

// Method to check if suggestion is expired
vendorSuggestionSchema.methods.isExpired = function() {
  return this.expiresAt < new Date();
};

// Static method to find pending suggestions for entrepreneur
vendorSuggestionSchema.statics.findPendingForEntrepreneur = function(entrepreneurId) {
  return this.find({
    entrepreneurId,
    status: 'pending',
    expiresAt: { $gt: new Date() }
  })
  .populate('mentorId', 'name email')
  .populate('vendorId', 'name email businessName')
  .populate('suggestedProducts.productId');
};

// Static method to find mentor's suggestions
vendorSuggestionSchema.statics.findByMentor = function(mentorId) {
  return this.find({ mentorId })
  .populate('entrepreneurId', 'name email businessName')
  .populate('vendorId', 'name email businessName')
  .sort({ createdAt: -1 });
};

// Static method to expire old suggestions
vendorSuggestionSchema.statics.expireOldSuggestions = async function() {
  const result = await this.updateMany(
    {
      status: 'pending',
      expiresAt: { $lt: new Date() }
    },
    {
      $set: { status: 'expired' }
    }
  );
  
  return result.modifiedCount;
};

// Pre-save middleware to create notification
vendorSuggestionSchema.pre('save', async function(next) {
  if (this.isNew) {
    try {
      const Notification = mongoose.model('Notification');
      await Notification.create({
        userId: this.entrepreneurId,
        type: 'vendor_suggestion',
        title: 'New Vendor Suggestion',
        content: `You have received a new vendor suggestion from your mentor`,
        data: {
          suggestionId: this._id,
          mentorId: this.mentorId,
          vendorId: this.vendorId
        }
      });
    } catch (error) {
      console.error('Error creating notification:', error);
    }
  }
  next();
});

module.exports = mongoose.model('VendorSuggestion', vendorSuggestionSchema);
