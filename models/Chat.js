const mongoose = require('mongoose');

const chatSchema = new mongoose.Schema({
  participants: [{
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    role: {
      type: String,
      enum: ['entrepreneur', 'vendor', 'mentor'],
      required: true
    },
    joinedAt: {
      type: Date,
      default: Date.now
    }
  }],
  type: {
    type: String,
    required: true,
    enum: ['mentor-vendor', 'mentor-entrepreneur', 'entrepreneur-vendor']
  },
  isActive: {
    type: Boolean,
    default: true
  },
  lastMessage: {
    content: String,
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    timestamp: {
      type: Date,
      default: Date.now
    }
  },
  unreadCount: [{
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    count: {
      type: Number,
      default: 0
    }
  }],
  metadata: {
    // For entrepreneur-vendor chats
    vendorAcceptanceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'VendorSuggestion'
    },
    // For mentor suggestions
    mentorSuggestionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'VendorSuggestion'
    }
  }
}, {
  timestamps: true
});

// Indexes for better query performance
chatSchema.index({ 'participants.userId': 1 });
chatSchema.index({ type: 1 });
chatSchema.index({ isActive: 1 });
chatSchema.index({ updatedAt: -1 });

// Method to add participant
chatSchema.methods.addParticipant = function(userId, role) {
  const existingParticipant = this.participants.find(
    p => p.userId.toString() === userId.toString()
  );
  
  if (!existingParticipant) {
    this.participants.push({ userId, role });
    // Initialize unread count for new participant
    this.unreadCount.push({ userId, count: 0 });
  }
  
  return this.save();
};

// Method to remove participant
chatSchema.methods.removeParticipant = function(userId) {
  this.participants = this.participants.filter(
    p => p.userId.toString() !== userId.toString()
  );
  this.unreadCount = this.unreadCount.filter(
    u => u.userId.toString() !== userId.toString()
  );
  
  return this.save();
};

// Method to update last message
chatSchema.methods.updateLastMessage = function(content, senderId) {
  this.lastMessage = {
    content,
    senderId,
    timestamp: new Date()
  };
  
  // Increment unread count for all participants except sender
  this.unreadCount.forEach(unread => {
    if (unread.userId.toString() !== senderId.toString()) {
      unread.count += 1;
    }
  });
  
  return this.save();
};

// Method to mark messages as read
chatSchema.methods.markAsRead = function(userId) {
  const unreadEntry = this.unreadCount.find(
    u => u.userId.toString() === userId.toString()
  );
  
  if (unreadEntry) {
    unreadEntry.count = 0;
  }
  
  return this.save();
};

// Method to check if user is participant
chatSchema.methods.isParticipant = function(userId) {
  return this.participants.some(
    p => p.userId.toString() === userId.toString()
  );
};

// Static method to find chat between users
chatSchema.statics.findBetweenUsers = function(userId1, userId2) {
  return this.findOne({
    'participants.userId': { $all: [userId1, userId2] },
    isActive: true
  });
};

// Static method to find user's chats
chatSchema.statics.findUserChats = function(userId) {
  return this.find({
    'participants.userId': userId,
    isActive: true
  })
  .populate('participants.userId', 'name email role profileImage')
  .populate('lastMessage.senderId', 'name')
  .sort({ updatedAt: -1 });
};

// Static method to create chat based on type and rules
chatSchema.statics.createChatIfAllowed = async function(user1Id, user2Id, user1Role, user2Role) {
  // Check chat rules
  const allowedCombinations = [
    ['mentor', 'vendor'],
    ['mentor', 'entrepreneur'],
    ['entrepreneur', 'vendor'] // Only after vendor acceptance
  ];
  
  const combination = [user1Role, user2Role].sort();
  const isAllowed = allowedCombinations.some(allowed => 
    allowed[0] === combination[0] && allowed[1] === combination[1]
  );
  
  if (!isAllowed) {
    throw new Error('Chat not allowed between these user types');
  }
  
  // For entrepreneur-vendor, check if vendor is accepted
  if (combination.includes('entrepreneur') && combination.includes('vendor')) {
    const Vendor = mongoose.model('Vendor');
    const entrepreneurId = user1Role === 'entrepreneur' ? user1Id : user2Id;
    const vendorUserId = user1Role === 'vendor' ? user1Id : user2Id;
    
    const vendor = await Vendor.findOne({ userId: vendorUserId });
    if (!vendor || !vendor.isAcceptedBy(entrepreneurId)) {
      throw new Error('Vendor must be accepted by entrepreneur before chat can be created');
    }
  }
  
  // Check if chat already exists
  const existingChat = await this.findBetweenUsers(user1Id, user2Id);
  if (existingChat) {
    return existingChat;
  }
  
  // Create new chat
  const chatType = combination.join('-');
  const chat = new this({
    participants: [
      { userId: user1Id, role: user1Role },
      { userId: user2Id, role: user2Role }
    ],
    type: chatType,
    unreadCount: [
      { userId: user1Id, count: 0 },
      { userId: user2Id, count: 0 }
    ]
  });
  
  return chat.save();
};

module.exports = mongoose.model('Chat', chatSchema);
