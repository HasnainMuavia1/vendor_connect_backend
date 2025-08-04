const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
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
  orderNumber: {
    type: String,
    unique: true,
    required: true
  },
  items: [{
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Product',
      required: true
    },
    quantity: {
      type: Number,
      required: true,
      min: [1, 'Quantity must be at least 1']
    },
    unitPrice: {
      type: Number,
      required: true,
      min: [0, 'Unit price cannot be negative']
    },
    totalPrice: {
      type: Number,
      required: true,
      min: [0, 'Total price cannot be negative']
    },
    specifications: {
      type: mongoose.Schema.Types.Mixed
    }
  }],
  totalAmount: {
    type: Number,
    required: true,
    min: [0, 'Total amount cannot be negative']
  },
  currency: {
    type: String,
    default: 'PKR',
    enum: ['PKR', 'USD', 'EUR', 'GBP']
  },
  status: {
    type: String,
    enum: ['pending', 'accepted', 'rejected', 'in_production', 'ready_to_ship', 'shipped', 'delivered', 'completed', 'cancelled'],
    default: 'pending'
  },
  paymentStatus: {
    type: String,
    enum: ['pending', 'partial', 'paid', 'refunded'],
    default: 'pending'
  },
  paymentMethod: {
    type: String,
    enum: ['cash_on_delivery', 'advance_payment', 'credit_30_days', 'credit_60_days', 'letter_of_credit'],
    required: true
  },
  shippingDetails: {
    address: {
      street: String,
      city: String,
      state: String,
      country: String,
      postalCode: String
    },
    method: {
      type: String,
      enum: ['pickup', 'courier', 'cargo', 'freight']
    },
    estimatedDelivery: Date,
    actualDelivery: Date,
    trackingNumber: String
  },
  timeline: {
    orderPlaced: {
      type: Date,
      default: Date.now
    },
    vendorResponse: Date,
    productionStart: Date,
    productionComplete: Date,
    shipped: Date,
    delivered: Date
  },
  notes: {
    entrepreneurNotes: String,
    vendorNotes: String,
    internalNotes: String
  },
  documents: [{
    type: {
      type: String,
      enum: ['invoice', 'receipt', 'shipping_label', 'quality_certificate', 'other']
    },
    url: String, // Cloudinary URL
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    uploadedAt: {
      type: Date,
      default: Date.now
    }
  }],
  cancellation: {
    reason: String,
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    cancelledAt: Date,
    refundAmount: Number
  }
}, {
  timestamps: true
});

// Indexes for better query performance
orderSchema.index({ entrepreneurId: 1 });
orderSchema.index({ vendorId: 1 });
orderSchema.index({ orderNumber: 1 });
orderSchema.index({ status: 1 });
orderSchema.index({ paymentStatus: 1 });
orderSchema.index({ createdAt: -1 });

// Virtual for getting entrepreneur details
orderSchema.virtual('entrepreneur', {
  ref: 'User',
  localField: 'entrepreneurId',
  foreignField: '_id',
  justOne: true
});

// Virtual for getting vendor details
orderSchema.virtual('vendor', {
  ref: 'User',
  localField: 'vendorId',
  foreignField: '_id',
  justOne: true
});

// Pre-save middleware to generate order number
orderSchema.pre('save', async function(next) {
  if (this.isNew && !this.orderNumber) {
    const count = await this.constructor.countDocuments();
    this.orderNumber = `ORD-${Date.now()}-${(count + 1).toString().padStart(4, '0')}`;
  }
  next();
});

// Method to accept order
orderSchema.methods.acceptOrder = function(vendorNotes = '') {
  if (this.status !== 'pending') {
    throw new Error('Order is no longer pending');
  }
  
  this.status = 'accepted';
  this.timeline.vendorResponse = new Date();
  this.notes.vendorNotes = vendorNotes;
  
  return this.save();
};

// Method to reject order
orderSchema.methods.rejectOrder = function(reason = '') {
  if (this.status !== 'pending') {
    throw new Error('Order is no longer pending');
  }
  
  this.status = 'rejected';
  this.timeline.vendorResponse = new Date();
  this.notes.vendorNotes = reason;
  
  return this.save();
};

// Method to update status
orderSchema.methods.updateStatus = function(newStatus, notes = '') {
  const validTransitions = {
    'pending': ['accepted', 'rejected', 'cancelled'],
    'accepted': ['in_production', 'cancelled'],
    'in_production': ['ready_to_ship', 'cancelled'],
    'ready_to_ship': ['shipped', 'cancelled'],
    'shipped': ['delivered', 'cancelled'],
    'delivered': ['completed'],
    'rejected': [],
    'cancelled': [],
    'completed': []
  };
  
  if (!validTransitions[this.status].includes(newStatus)) {
    throw new Error(`Cannot transition from ${this.status} to ${newStatus}`);
  }
  
  this.status = newStatus;
  
  // Update timeline
  switch (newStatus) {
    case 'in_production':
      this.timeline.productionStart = new Date();
      break;
    case 'ready_to_ship':
      this.timeline.productionComplete = new Date();
      break;
    case 'shipped':
      this.timeline.shipped = new Date();
      break;
    case 'delivered':
      this.timeline.delivered = new Date();
      break;
  }
  
  if (notes) {
    this.notes.vendorNotes = notes;
  }
  
  return this.save();
};

// Method to cancel order
orderSchema.methods.cancelOrder = function(reason, cancelledBy, refundAmount = 0) {
  if (['completed', 'cancelled'].includes(this.status)) {
    throw new Error('Cannot cancel completed or already cancelled order');
  }
  
  this.status = 'cancelled';
  this.cancellation = {
    reason,
    cancelledBy,
    cancelledAt: new Date(),
    refundAmount
  };
  
  return this.save();
};

// Method to add document
orderSchema.methods.addDocument = function(type, url, uploadedBy) {
  this.documents.push({
    type,
    url,
    uploadedBy,
    uploadedAt: new Date()
  });
  
  return this.save();
};

// Method to calculate total amount
orderSchema.methods.calculateTotal = function() {
  this.totalAmount = this.items.reduce((total, item) => total + item.totalPrice, 0);
  return this.totalAmount;
};

// Static method to find orders by entrepreneur
orderSchema.statics.findByEntrepreneur = function(entrepreneurId, status = null) {
  const query = { entrepreneurId };
  if (status) query.status = status;
  
  return this.find(query)
    .populate('vendorId', 'name email businessName')
    .populate('items.productId', 'title images')
    .sort({ createdAt: -1 });
};

// Static method to find orders by vendor
orderSchema.statics.findByVendor = function(vendorId, status = null) {
  const query = { vendorId };
  if (status) query.status = status;
  
  return this.find(query)
    .populate('entrepreneurId', 'name email businessName')
    .populate('items.productId', 'title images')
    .sort({ createdAt: -1 });
};

// Static method to get order statistics
orderSchema.statics.getStatistics = async function(vendorId = null) {
  const matchStage = vendorId ? { vendorId: new mongoose.Types.ObjectId(vendorId) } : {};
  
  const stats = await this.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        totalAmount: { $sum: '$totalAmount' }
      }
    }
  ]);
  
  return stats;
};

module.exports = mongoose.model('Order', orderSchema);
