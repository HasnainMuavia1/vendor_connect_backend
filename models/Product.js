const mongoose = require('mongoose');

const productSchema = new mongoose.Schema({
  vendorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Vendor',
    required: true
  },
  title: {
    type: String,
    required: [true, 'Product title is required'],
    trim: true,
    maxlength: [200, 'Title cannot exceed 200 characters']
  },
  description: {
    type: String,
    required: [true, 'Product description is required'],
    trim: true,
    maxlength: [2000, 'Description cannot exceed 2000 characters']
  },
  price: {
    amount: {
      type: Number,
      required: [true, 'Price is required'],
      min: [0, 'Price cannot be negative']
    },
    currency: {
      type: String,
      default: 'PKR',
      enum: ['PKR', 'USD', 'EUR', 'GBP']
    },
    unit: {
      type: String,
      required: [true, 'Price unit is required'],
      enum: ['piece', 'kg', 'gram', 'liter', 'meter', 'yard', 'dozen', 'set', 'box', 'carton']
    }
  },
  category: {
    type: String,
    required: [true, 'Category is required'],
    enum: [
      'raw_materials', 'finished_goods', 'machinery', 'tools', 'packaging',
      'electronics', 'textiles', 'food_items', 'chemicals', 'automotive_parts',
      'construction_materials', 'furniture', 'handicrafts', 'jewelry', 'other'
    ]
  },
  minimumOrderQuantity: {
    type: Number,
    required: [true, 'Minimum order quantity is required'],
    min: [1, 'MOQ must be at least 1']
  },
  stock: {
    available: {
      type: Number,
      required: [true, 'Available stock is required'],
      min: [0, 'Stock cannot be negative']
    },
    reserved: {
      type: Number,
      default: 0,
      min: [0, 'Reserved stock cannot be negative']
    },
    unit: {
      type: String,
      required: [true, 'Stock unit is required'],
      enum: ['piece', 'kg', 'gram', 'liter', 'meter', 'yard', 'dozen', 'set', 'box', 'carton']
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
    },
    isPrimary: {
      type: Boolean,
      default: false
    }
  }],
  specifications: {
    dimensions: {
      length: Number,
      width: Number,
      height: Number,
      unit: {
        type: String,
        enum: ['cm', 'inch', 'mm', 'meter'],
        default: 'cm'
      }
    },
    weight: {
      value: Number,
      unit: {
        type: String,
        enum: ['kg', 'gram', 'pound'],
        default: 'kg'
      }
    },
    material: String,
    color: [String],
    brand: String,
    model: String,
    customAttributes: [{
      name: String,
      value: String
    }]
  },
  qualityStandards: [{
    standard: String,
    certified: Boolean,
    certificateUrl: String // Cloudinary URL
  }],
  leadTime: {
    min: {
      type: Number,
      required: true,
      min: [1, 'Minimum lead time must be at least 1 day']
    },
    max: {
      type: Number,
      required: true,
      min: [1, 'Maximum lead time must be at least 1 day']
    },
    unit: {
      type: String,
      enum: ['days', 'weeks', 'months'],
      default: 'days'
    }
  },
  isActive: {
    type: Boolean,
    default: true
  },
  tags: [{
    type: String,
    trim: true,
    lowercase: true
  }],
  totalOrders: {
    type: Number,
    default: 0
  },
  totalQuantitySold: {
    type: Number,
    default: 0
  },
  averageRating: {
    type: Number,
    default: 0,
    min: 0,
    max: 5
  },
  reviewCount: {
    type: Number,
    default: 0
  }
}, {
  timestamps: true
});

// Indexes for better query performance
productSchema.index({ vendorId: 1 });
productSchema.index({ category: 1 });
productSchema.index({ isActive: 1 });
productSchema.index({ 'price.amount': 1 });
productSchema.index({ tags: 1 });
productSchema.index({ title: 'text', description: 'text', tags: 'text' });

// Virtual for getting vendor details
productSchema.virtual('vendor', {
  ref: 'Vendor',
  localField: 'vendorId',
  foreignField: '_id',
  justOne: true
});

// Method to check if product is in stock
productSchema.methods.isInStock = function(quantity = 1) {
  return (this.stock.available - this.stock.reserved) >= quantity;
};

// Method to reserve stock
productSchema.methods.reserveStock = function(quantity) {
  if (!this.isInStock(quantity)) {
    throw new Error('Insufficient stock available');
  }
  this.stock.reserved += quantity;
  return this.save();
};

// Method to release reserved stock
productSchema.methods.releaseStock = function(quantity) {
  this.stock.reserved = Math.max(0, this.stock.reserved - quantity);
  return this.save();
};

// Method to confirm sale (reduce available stock)
productSchema.methods.confirmSale = function(quantity) {
  if (this.stock.reserved < quantity) {
    throw new Error('Not enough reserved stock');
  }
  this.stock.available -= quantity;
  this.stock.reserved -= quantity;
  this.totalOrders += 1;
  this.totalQuantitySold += quantity;
  return this.save();
};

// Method to get primary image
productSchema.methods.getPrimaryImage = function() {
  const primaryImage = this.images.find(img => img.isPrimary);
  return primaryImage ? primaryImage.url : (this.images.length > 0 ? this.images[0].url : null);
};

// Static method to find by category
productSchema.statics.findByCategory = function(category) {
  return this.find({ category, isActive: true }).populate('vendorId');
};

// Static method to search products
productSchema.statics.searchProducts = function(query, filters = {}) {
  const searchQuery = {
    isActive: true,
    ...filters
  };

  if (query) {
    searchQuery.$text = { $search: query };
  }

  return this.find(searchQuery).populate('vendorId');
};

// Pre-save middleware to ensure only one primary image
productSchema.pre('save', function(next) {
  if (this.images && this.images.length > 0) {
    const primaryImages = this.images.filter(img => img.isPrimary);
    if (primaryImages.length === 0) {
      this.images[0].isPrimary = true;
    } else if (primaryImages.length > 1) {
      // Keep only the first primary image
      this.images.forEach((img, index) => {
        img.isPrimary = index === this.images.findIndex(i => i.isPrimary);
      });
    }
  }
  next();
});

module.exports = mongoose.model('Product', productSchema);
