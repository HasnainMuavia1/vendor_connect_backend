const express = require('express');
const { body, query, validationResult } = require('express-validator');
const Chat = require('../models/Chat');
const Message = require('../models/Message');
const User = require('../models/User');
const { auth } = require('../middleware/auth');
const { documentUpload } = require('../config/cloudinary');

const router = express.Router();

// @route   GET /api/messages/chats
// @desc    Get user's chats
// @access  Private
router.get('/chats', auth, async (req, res) => {
  try {
    const chats = await Chat.findUserChats(req.user._id);

    // Add unread count for current user
    const chatsWithUnread = chats.map(chat => {
      const chatObj = chat.toObject();
      const unreadEntry = chat.unreadCount.find(
        u => u.userId.toString() === req.user._id.toString()
      );
      chatObj.unreadCount = unreadEntry ? unreadEntry.count : 0;
      return chatObj;
    });

    res.json({
      success: true,
      data: { chats: chatsWithUnread }
    });

  } catch (error) {
    console.error('Get chats error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching chats'
    });
  }
});

// @route   POST /api/messages/chats
// @desc    Create or get existing chat
// @access  Private
router.post('/chats', [
  auth,
  body('participantId')
    .isMongoId()
    .withMessage('Valid participant ID is required')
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

    const { participantId } = req.body;

    // Get participant details
    const participant = await User.findById(participantId).select('role');
    if (!participant) {
      return res.status(404).json({
        success: false,
        message: 'Participant not found'
      });
    }

    // Check if chat already exists
    let chat = await Chat.findBetweenUsers(req.user._id, participantId);

    if (!chat) {
      // Create new chat if allowed
      try {
        chat = await Chat.createChatIfAllowed(
          req.user._id,
          participantId,
          req.user.role,
          participant.role
        );
      } catch (error) {
        return res.status(400).json({
          success: false,
          message: error.message
        });
      }
    }

    // Populate chat details
    await chat.populate('participants.userId', 'name email role profileImage');

    res.json({
      success: true,
      data: { chat }
    });

  } catch (error) {
    console.error('Create/get chat error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while creating/getting chat'
    });
  }
});

// @route   GET /api/messages/:chatId
// @desc    Get chat messages
// @access  Private
router.get('/:chatId', [
  auth,
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 })
], async (req, res) => {
  try {
    const { page = 1, limit = 50 } = req.query;

    // Verify user is participant in chat
    const chat = await Chat.findById(req.params.chatId);
    if (!chat) {
      return res.status(404).json({
        success: false,
        message: 'Chat not found'
      });
    }

    if (!chat.isParticipant(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You are not a participant in this chat.'
      });
    }

    // Get messages
    const messages = await Message.getChatMessages(
      req.params.chatId,
      parseInt(page),
      parseInt(limit)
    );

    // Mark messages as read
    await chat.markAsRead(req.user._id);

    // Mark individual messages as read
    const unreadMessages = messages.filter(msg => 
      !msg.readBy.some(read => read.userId.toString() === req.user._id.toString())
    );

    for (const message of unreadMessages) {
      await message.markAsRead(req.user._id);
    }

    res.json({
      success: true,
      data: {
        messages: messages.reverse(), // Reverse to show oldest first
        pagination: {
          currentPage: parseInt(page),
          limit: parseInt(limit),
          hasMore: messages.length === parseInt(limit)
        }
      }
    });

  } catch (error) {
    console.error('Get messages error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching messages'
    });
  }
});

// @route   POST /api/messages
// @desc    Send message
// @access  Private
router.post('/', [
  auth,
  body('chatId')
    .isMongoId()
    .withMessage('Valid chat ID is required'),
  body('text')
    .optional()
    .trim()
    .isLength({ min: 1, max: 2000 })
    .withMessage('Message text must be between 1 and 2000 characters'),
  body('replyTo')
    .optional()
    .isMongoId()
    .withMessage('Valid reply message ID is required')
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

    const { chatId, text, replyTo } = req.body;

    // Verify chat exists and user is participant
    const chat = await Chat.findById(chatId);
    if (!chat) {
      return res.status(404).json({
        success: false,
        message: 'Chat not found'
      });
    }

    if (!chat.isParticipant(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You are not a participant in this chat.'
      });
    }

    // Validate reply message if provided
    if (replyTo) {
      const replyMessage = await Message.findOne({ _id: replyTo, chatId });
      if (!replyMessage) {
        return res.status(400).json({
          success: false,
          message: 'Reply message not found in this chat'
        });
      }
    }

    // Create message
    const messageData = {
      chatId,
      senderId: req.user._id,
      text,
      replyTo
    };

    const message = new Message(messageData);
    await message.save();

    // Populate message details
    await message.populate([
      { path: 'senderId', select: 'name profileImage role' },
      { path: 'replyTo', select: 'text senderId' }
    ]);

    // Update chat's last message and unread counts
    await chat.updateLastMessage(text || 'Attachment', req.user._id);

    // Emit message via WebSocket
    const io = req.app.get('io');
    if (io) {
      // Emit to chat room
      io.to(`chat_${chatId}`).emit('new_message', {
        message: message.toObject(),
        chatId
      });

      // Emit to individual user rooms for notifications
      chat.participants.forEach(participant => {
        if (participant.userId.toString() !== req.user._id.toString()) {
          io.to(`user_${participant.userId}`).emit('new_notification', {
            type: 'new_message',
            chatId,
            message: text || 'Attachment',
            senderName: req.user.name
          });
        }
      });
    }

    res.status(201).json({
      success: true,
      message: 'Message sent successfully',
      data: { message }
    });

  } catch (error) {
    console.error('Send message error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while sending message'
    });
  }
});

// @route   POST /api/messages/:messageId/attachments
// @desc    Upload message attachments
// @access  Private
router.post('/:messageId/attachments', [
  auth,
  documentUpload.array('attachments', 3) // Max 3 attachments per message
], async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No attachment files provided'
      });
    }

    // Find message and verify ownership
    const message = await Message.findById(req.params.messageId);
    if (!message) {
      return res.status(404).json({
        success: false,
        message: 'Message not found'
      });
    }

    if (message.senderId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You can only add attachments to your own messages.'
      });
    }

    // Verify user is participant in chat
    const chat = await Chat.findById(message.chatId);
    if (!chat || !chat.isParticipant(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Process attachments
    const attachments = req.files.map(file => {
      let type = 'document';
      if (file.mimetype.startsWith('image/')) type = 'image';
      else if (file.mimetype.startsWith('video/')) type = 'video';
      else if (file.mimetype.startsWith('audio/')) type = 'audio';

      return {
        type,
        url: file.path,
        publicId: file.filename,
        filename: file.originalname,
        size: file.size,
        mimeType: file.mimetype
      };
    });

    // Add attachments to message
    message.attachments.push(...attachments);
    await message.save();

    // Update chat's last message if this was the first content
    if (!message.text) {
      await chat.updateLastMessage('Attachment', req.user._id);
    }

    // Emit updated message via WebSocket
    const io = req.app.get('io');
    if (io) {
      io.to(`chat_${message.chatId}`).emit('message_updated', {
        messageId: message._id,
        attachments
      });
    }

    res.json({
      success: true,
      message: 'Attachments uploaded successfully',
      data: { attachments }
    });

  } catch (error) {
    console.error('Upload attachments error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while uploading attachments'
    });
  }
});

// @route   PUT /api/messages/:messageId
// @desc    Edit message
// @access  Private
router.put('/:messageId', [
  auth,
  body('text')
    .trim()
    .isLength({ min: 1, max: 2000 })
    .withMessage('Message text must be between 1 and 2000 characters')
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

    const { text } = req.body;

    // Find message
    const message = await Message.findById(req.params.messageId);
    if (!message) {
      return res.status(404).json({
        success: false,
        message: 'Message not found'
      });
    }

    // Check if user can modify message
    if (!message.canModify(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You can only edit your own messages.'
      });
    }

    // Edit message
    await message.editMessage(text);

    // Emit updated message via WebSocket
    const io = req.app.get('io');
    if (io) {
      io.to(`chat_${message.chatId}`).emit('message_updated', {
        messageId: message._id,
        text,
        isEdited: true,
        editedAt: message.editedAt
      });
    }

    res.json({
      success: true,
      message: 'Message edited successfully',
      data: { message }
    });

  } catch (error) {
    console.error('Edit message error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while editing message'
    });
  }
});

// @route   DELETE /api/messages/:messageId
// @desc    Delete message
// @access  Private
router.delete('/:messageId', auth, async (req, res) => {
  try {
    // Find message
    const message = await Message.findById(req.params.messageId);
    if (!message) {
      return res.status(404).json({
        success: false,
        message: 'Message not found'
      });
    }

    // Check if user can modify message
    if (!message.canModify(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You can only delete your own messages.'
      });
    }

    // Soft delete message
    await message.softDelete();

    // Emit deleted message via WebSocket
    const io = req.app.get('io');
    if (io) {
      io.to(`chat_${message.chatId}`).emit('message_deleted', {
        messageId: message._id
      });
    }

    res.json({
      success: true,
      message: 'Message deleted successfully'
    });

  } catch (error) {
    console.error('Delete message error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while deleting message'
    });
  }
});

// @route   POST /api/messages/:messageId/reactions
// @desc    Add reaction to message
// @access  Private
router.post('/:messageId/reactions', [
  auth,
  body('emoji')
    .isIn(['👍', '👎', '❤️', '😊', '😢', '😮', '😡'])
    .withMessage('Invalid emoji reaction')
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

    const { emoji } = req.body;

    // Find message
    const message = await Message.findById(req.params.messageId);
    if (!message) {
      return res.status(404).json({
        success: false,
        message: 'Message not found'
      });
    }

    // Verify user is participant in chat
    const chat = await Chat.findById(message.chatId);
    if (!chat || !chat.isParticipant(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Add reaction
    await message.addReaction(req.user._id, emoji);

    // Emit reaction via WebSocket
    const io = req.app.get('io');
    if (io) {
      io.to(`chat_${message.chatId}`).emit('message_reaction', {
        messageId: message._id,
        userId: req.user._id,
        emoji,
        userName: req.user.name
      });
    }

    res.json({
      success: true,
      message: 'Reaction added successfully'
    });

  } catch (error) {
    console.error('Add reaction error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while adding reaction'
    });
  }
});

// @route   DELETE /api/messages/:messageId/reactions
// @desc    Remove reaction from message
// @access  Private
router.delete('/:messageId/reactions', auth, async (req, res) => {
  try {
    // Find message
    const message = await Message.findById(req.params.messageId);
    if (!message) {
      return res.status(404).json({
        success: false,
        message: 'Message not found'
      });
    }

    // Verify user is participant in chat
    const chat = await Chat.findById(message.chatId);
    if (!chat || !chat.isParticipant(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    // Remove reaction
    await message.removeReaction(req.user._id);

    // Emit reaction removal via WebSocket
    const io = req.app.get('io');
    if (io) {
      io.to(`chat_${message.chatId}`).emit('message_reaction_removed', {
        messageId: message._id,
        userId: req.user._id
      });
    }

    res.json({
      success: true,
      message: 'Reaction removed successfully'
    });

  } catch (error) {
    console.error('Remove reaction error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while removing reaction'
    });
  }
});

module.exports = router;
