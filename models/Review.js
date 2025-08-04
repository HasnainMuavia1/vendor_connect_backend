const mongoose = require('mongoose');

const reviewSchema = new mongoose.Schema({
  vendorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  entrepreneurId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  orderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Order',
    required: true
  },
  rating: {
    type: Number,
    required: [true, 'Rating is required'],
    min: [1, 'Rating must be at least 1'],
    max: [5, 'Rating cannot exceed 5']
  },
  reviewText: {
    type: String,
    required: [true, 'Review text is required'],
    trim: true,
    minlength: [10, 'Review must be at least 10 characters'],
    maxlength: [1000, 'Review cannot exceed 1000 characters']
  },
  aspects: {
    productQuality: {
      type: Number,
      min: 1,
      max: 5
    },
    communication: {
      type: Number,
      min: 1,
      max: 5
    },
    delivery: {
      type: Number,
      min: 1,
      max: 5
    },
    pricing: {
      type: Number,
      min: 1,
      max: 5
    }
  },
  images: [{
    url: {
      type: String,
      required: true
    },
    publicId: {
      type: String,
      required: true
    }
  }],
  isVerifiedPurchase: {
    type: Boolean,
    default: true
  },
  vendorResponse: {
    text: String,
    respondedAt: Date
  },
  helpfulVotes: {
    type: Number,
    default: 0
  },
  reportedBy: [{
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    reason: String,
    reportedAt: {
      type: Date,
      default: Date.now
    }
  }],
  status: {
    type: String,
    enum: ['active', 'hidden', 'reported', 'removed'],
    default: 'active'
  }
}, {
  timestamps: true
});

// Indexes for better query performance
reviewSchema.index({ vendorId: 1, createdAt: -1 });
reviewSchema.index({ entrepreneurId: 1 });
reviewSchema.index({ orderId: 1 });
reviewSchema.index({ rating: -1 });
reviewSchema.index({ status: 1 });

// Compound index to prevent duplicate reviews
reviewSchema.index({ vendorId: 1, entrepreneurId: 1, orderId: 1 }, { unique: true });

// Virtual for getting vendor details
reviewSchema.virtual('vendor', {
  ref: 'User',
  localField: 'vendorId',
  foreignField: '_id',
  justOne: true
});

// Virtual for getting entrepreneur details
reviewSchema.virtual('entrepreneur', {
  ref: 'User',
  localField: 'entrepreneurId',
  foreignField: '_id',
  justOne: true
});

// Virtual for getting order details
reviewSchema.virtual('order', {
  ref: 'Order',
  localField: 'orderId',
  foreignField: '_id',
  justOne: true
});

// Method to add vendor response
reviewSchema.methods.addVendorResponse = function(responseText) {
  this.vendorResponse = {
    text: responseText,
    respondedAt: new Date()
  };
  return this.save();
};

// Method to add helpful vote
reviewSchema.methods.addHelpfulVote = function() {
  this.helpfulVotes += 1;
  return this.save();
};

// Method to report review
reviewSchema.methods.reportReview = function(userId, reason) {
  // Check if user already reported
  const alreadyReported = this.reportedBy.some(
    report => report.userId.toString() === userId.toString()
  );
  
  if (!alreadyReported) {
    this.reportedBy.push({ userId, reason });
    
    // Auto-hide if reported by multiple users
    if (this.reportedBy.length >= 3) {
      this.status = 'reported';
    }
  }
  
  return this.save();
};

// Static method to get vendor reviews
reviewSchema.statics.getVendorReviews = function(vendorId, page = 1, limit = 20) {
  const skip = (page - 1) * limit;
  
  return this.find({ 
    vendorId, 
    status: 'active' 
  })
  .populate('entrepreneurId', 'name profileImage')
  .populate('orderId', 'orderNumber createdAt')
  .sort({ createdAt: -1 })
  .skip(skip)
  .limit(limit);
};

// Static method to calculate vendor rating statistics
reviewSchema.statics.getVendorRatingStats = async function(vendorId) {
  const stats = await this.aggregate([
    {
      $match: { 
        vendorId: new mongoose.Types.ObjectId(vendorId),
        status: 'active'
      }
    },
    {
      $group: {
        _id: null,
        averageRating: { $avg: '$rating' },
        totalReviews: { $sum: 1 },
        ratingDistribution: {
          $push: '$rating'
        },
        averageAspects: {
          $avg: {
            productQuality: '$aspects.productQuality',
            communication: '$aspects.communication',
            delivery: '$aspects.delivery',
            pricing: '$aspects.pricing'
          }
        }
      }
    },
    {
      $project: {
        averageRating: { $round: ['$averageRating', 1] },
        totalReviews: 1,
        ratingCounts: {
          5: {
            $size: {
              $filter: {
                input: '$ratingDistribution',
                cond: { $eq: ['$$this', 5] }
              }
            }
          },
          4: {
            $size: {
              $filter: {
                input: '$ratingDistribution',
                cond: { $eq: ['$$this', 4] }
              }
            }
          },
          3: {
            $size: {
              $filter: {
                input: '$ratingDistribution',
                cond: { $eq: ['$$this', 3] }
              }
            }
          },
          2: {
            $size: {
              $filter: {
                input: '$ratingDistribution',
                cond: { $eq: ['$$this', 2] }
              }
            }
          },
          1: {
            $size: {
              $filter: {
                input: '$ratingDistribution',
                cond: { $eq: ['$$this', 1] }
              }
            }
          }
        },
        averageAspects: 1
      }
    }
  ]);
  
  return stats[0] || {
    averageRating: 0,
    totalReviews: 0,
    ratingCounts: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
    averageAspects: {
      productQuality: 0,
      communication: 0,
      delivery: 0,
      pricing: 0
    }
  };
};

// Post-save middleware to update vendor rating
reviewSchema.post('save', async function(doc) {
  try {
    const Vendor = mongoose.model('Vendor');
    const stats = await this.constructor.getVendorRatingStats(doc.vendorId);
    
    await Vendor.findOneAndUpdate(
      { userId: doc.vendorId },
      {
        $set: {
          'rating.average': stats.averageRating,
          'rating.count': stats.totalReviews
        }
      }
    );
  } catch (error) {
    console.error('Error updating vendor rating:', error);
  }
});

module.exports = mongoose.model('Review', reviewSchema);
