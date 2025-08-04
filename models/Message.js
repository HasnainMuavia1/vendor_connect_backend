const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
  chatId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Chat',
    required: true
  },
  senderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  text: {
    type: String,
    required: function() {
      return !this.attachments || this.attachments.length === 0;
    },
    maxlength: [2000, 'Message cannot exceed 2000 characters']
  },
  attachments: [{
    type: {
      type: String,
      enum: ['image', 'document', 'video', 'audio'],
      required: true
    },
    url: {
      type: String,
      required: true
    },
    publicId: {
      type: String,
      required: true
    },
    filename: String,
    size: Number, // in bytes
    mimeType: String
  }],
  messageType: {
    type: String,
    enum: ['text', 'image', 'document', 'system', 'order_update', 'vendor_suggestion'],
    default: 'text'
  },
  isEdited: {
    type: Boolean,
    default: false
  },
  editedAt: Date,
  readBy: [{
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    readAt: {
      type: Date,
      default: Date.now
    }
  }],
  replyTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Message'
  },
  reactions: [{
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    emoji: {
      type: String,
      enum: ['👍', '👎', '❤️', '😊', '😢', '😮', '😡']
    },
    createdAt: {
      type: Date,
      default: Date.now
    }
  }],
  isDeleted: {
    type: Boolean,
    default: false
  },
  deletedAt: Date,
  systemData: {
    // For system messages like vendor acceptance, order updates
    type: String,
    data: mongoose.Schema.Types.Mixed
  }
}, {
  timestamps: true
});

// Indexes for better query performance
messageSchema.index({ chatId: 1, createdAt: -1 });
messageSchema.index({ senderId: 1 });
messageSchema.index({ messageType: 1 });
messageSchema.index({ isDeleted: 1 });

// Virtual for getting sender details
messageSchema.virtual('sender', {
  ref: 'User',
  localField: 'senderId',
  foreignField: '_id',
  justOne: true
});

// Method to mark message as read by user
messageSchema.methods.markAsRead = function(userId) {
  const existingRead = this.readBy.find(
    read => read.userId.toString() === userId.toString()
  );
  
  if (!existingRead) {
    this.readBy.push({ userId, readAt: new Date() });
    return this.save();
  }
  
  return Promise.resolve(this);
};

// Method to add reaction
messageSchema.methods.addReaction = function(userId, emoji) {
  // Remove existing reaction from this user
  this.reactions = this.reactions.filter(
    reaction => reaction.userId.toString() !== userId.toString()
  );
  
  // Add new reaction
  this.reactions.push({ userId, emoji });
  return this.save();
};

// Method to remove reaction
messageSchema.methods.removeReaction = function(userId) {
  this.reactions = this.reactions.filter(
    reaction => reaction.userId.toString() !== userId.toString()
  );
  return this.save();
};

// Method to edit message
messageSchema.methods.editMessage = function(newText) {
  this.text = newText;
  this.isEdited = true;
  this.editedAt = new Date();
  return this.save();
};

// Method to soft delete message
messageSchema.methods.softDelete = function() {
  this.isDeleted = true;
  this.deletedAt = new Date();
  this.text = 'This message was deleted';
  this.attachments = [];
  return this.save();
};

// Method to check if user can edit/delete message
messageSchema.methods.canModify = function(userId) {
  return this.senderId.toString() === userId.toString() && !this.isDeleted;
};

// Static method to get chat messages with pagination
messageSchema.statics.getChatMessages = function(chatId, page = 1, limit = 50) {
  const skip = (page - 1) * limit;
  
  return this.find({ 
    chatId, 
    isDeleted: false 
  })
  .populate('senderId', 'name profileImage role')
  .populate('replyTo', 'text senderId')
  .sort({ createdAt: -1 })
  .skip(skip)
  .limit(limit);
};

// Static method to create system message
messageSchema.statics.createSystemMessage = function(chatId, type, data, text) {
  return this.create({
    chatId,
    senderId: null, // System message
    text: text || 'System message',
    messageType: 'system',
    systemData: { type, data }
  });
};

// Pre-save middleware to update chat's last message
messageSchema.pre('save', async function(next) {
  if (this.isNew && !this.isDeleted) {
    try {
      const Chat = mongoose.model('Chat');
      await Chat.findByIdAndUpdate(this.chatId, {
        $set: {
          'lastMessage.content': this.text || 'Attachment',
          'lastMessage.senderId': this.senderId,
          'lastMessage.timestamp': this.createdAt || new Date()
        }
      });
    } catch (error) {
      console.error('Error updating chat last message:', error);
    }
  }
  next();
});

module.exports = mongoose.model('Message', messageSchema);
