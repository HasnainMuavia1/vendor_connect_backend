const express = require('express');
const { body, query, validationResult } = require('express-validator');
const { auth, authorize, optionalAuth } = require('../middleware/auth');

const router = express.Router();

// Mock FAQ data (in production, this would come from database)
const faqs = [
  {
    id: 1,
    question: "How do I register as a vendor?",
    answer: "To register as a vendor, click on 'Sign Up' and select 'Vendor' as your role. Fill in your business details and upload required verification documents.",
    category: "registration"
  },
  {
    id: 2,
    question: "How does the mentor suggestion system work?",
    answer: "Mentors can suggest vendors to entrepreneurs based on their business needs. Entrepreneurs can accept or reject these suggestions. Once accepted, they can directly communicate with the vendor.",
    category: "mentorship"
  },
  {
    id: 3,
    question: "What payment methods are supported?",
    answer: "We support various payment methods including cash on delivery, advance payment, 30-day credit, 60-day credit, and letter of credit.",
    category: "payments"
  },
  {
    id: 4,
    question: "How do I place a bulk order?",
    answer: "Once you're accepted by a vendor, you can browse their products and place bulk orders. Make sure to meet the minimum order quantity requirements.",
    category: "orders"
  },
  {
    id: 5,
    question: "How do I get verified as a vendor?",
    answer: "Upload your business license, tax certificate, and bank statement through your vendor profile. Our admin team will review and verify your documents.",
    category: "verification"
  },
  {
    id: 6,
    question: "Can I chat with vendors directly?",
    answer: "You can chat with vendors only after they accept you through a mentor's suggestion. Mentors can chat with both entrepreneurs and vendors freely.",
    category: "communication"
  },
  {
    id: 7,
    question: "How do I track my order?",
    answer: "You can track your order status in the Orders section. Vendors will update the status and provide tracking numbers when items are shipped.",
    category: "orders"
  },
  {
    id: 8,
    question: "What if I need to cancel an order?",
    answer: "You can cancel orders that haven't been shipped yet. Go to your order details and click 'Cancel Order', then provide a reason for cancellation.",
    category: "orders"
  }
];

// Mock support tickets storage (in production, this would be in database)
let supportTickets = [];
let ticketIdCounter = 1;

// @route   GET /api/support/faqs
// @desc    Get frequently asked questions
// @access  Public
router.get('/faqs', [
  query('category').optional().isString(),
  query('search').optional().isString()
], async (req, res) => {
  try {
    const { category, search } = req.query;
    
    let filteredFaqs = faqs;

    // Filter by category
    if (category) {
      filteredFaqs = filteredFaqs.filter(faq => 
        faq.category.toLowerCase() === category.toLowerCase()
      );
    }

    // Search in questions and answers
    if (search) {
      const searchTerm = search.toLowerCase();
      filteredFaqs = filteredFaqs.filter(faq =>
        faq.question.toLowerCase().includes(searchTerm) ||
        faq.answer.toLowerCase().includes(searchTerm)
      );
    }

    // Get unique categories
    const categories = [...new Set(faqs.map(faq => faq.category))];

    res.json({
      success: true,
      data: {
        faqs: filteredFaqs,
        categories,
        totalFaqs: filteredFaqs.length
      }
    });

  } catch (error) {
    console.error('Get FAQs error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching FAQs'
    });
  }
});

// @route   POST /api/support/contact
// @desc    Submit support ticket
// @access  Private
router.post('/contact', [
  auth,
  body('subject')
    .trim()
    .isLength({ min: 5, max: 200 })
    .withMessage('Subject must be between 5 and 200 characters'),
  body('message')
    .trim()
    .isLength({ min: 10, max: 2000 })
    .withMessage('Message must be between 10 and 2000 characters'),
  body('category')
    .isIn(['technical', 'billing', 'account', 'orders', 'general'])
    .withMessage('Invalid category'),
  body('priority')
    .optional()
    .isIn(['low', 'medium', 'high', 'urgent'])
    .withMessage('Invalid priority')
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

    const { subject, message, category, priority = 'medium' } = req.body;

    // Create support ticket (in production, save to database)
    const ticket = {
      id: ticketIdCounter++,
      userId: req.user._id,
      userName: req.user.name,
      userEmail: req.user.email,
      subject,
      message,
      category,
      priority,
      status: 'open',
      createdAt: new Date(),
      updatedAt: new Date()
    };

    supportTickets.push(ticket);

    // In production, you would:
    // 1. Save to database
    // 2. Send email notification to support team
    // 3. Create internal notification for admin

    res.status(201).json({
      success: true,
      message: 'Support ticket submitted successfully',
      data: {
        ticket: {
          id: ticket.id,
          subject: ticket.subject,
          category: ticket.category,
          priority: ticket.priority,
          status: ticket.status,
          createdAt: ticket.createdAt
        }
      }
    });

  } catch (error) {
    console.error('Submit support ticket error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while submitting support ticket'
    });
  }
});

// @route   GET /api/support/tickets
// @desc    Get user's support tickets
// @access  Private
router.get('/tickets', [
  auth,
  query('status').optional().isIn(['open', 'in_progress', 'resolved', 'closed']),
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 50 })
], async (req, res) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;

    // Filter user's tickets
    let userTickets = supportTickets.filter(ticket => 
      ticket.userId.toString() === req.user._id.toString()
    );

    // Filter by status
    if (status) {
      userTickets = userTickets.filter(ticket => ticket.status === status);
    }

    // Sort by creation date (newest first)
    userTickets.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    // Pagination
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const paginatedTickets = userTickets.slice(skip, skip + parseInt(limit));

    res.json({
      success: true,
      data: {
        tickets: paginatedTickets.map(ticket => ({
          id: ticket.id,
          subject: ticket.subject,
          category: ticket.category,
          priority: ticket.priority,
          status: ticket.status,
          createdAt: ticket.createdAt,
          updatedAt: ticket.updatedAt
        })),
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(userTickets.length / parseInt(limit)),
          totalTickets: userTickets.length,
          hasNext: skip + paginatedTickets.length < userTickets.length,
          hasPrev: parseInt(page) > 1
        }
      }
    });

  } catch (error) {
    console.error('Get support tickets error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching support tickets'
    });
  }
});

// @route   GET /api/support/tickets/:ticketId
// @desc    Get support ticket details
// @access  Private
router.get('/tickets/:ticketId', auth, async (req, res) => {
  try {
    const ticketId = parseInt(req.params.ticketId);
    const ticket = supportTickets.find(t => t.id === ticketId);

    if (!ticket) {
      return res.status(404).json({
        success: false,
        message: 'Support ticket not found'
      });
    }

    // Check if user owns this ticket or is admin
    if (ticket.userId.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Access denied'
      });
    }

    res.json({
      success: true,
      data: { ticket }
    });

  } catch (error) {
    console.error('Get support ticket error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching support ticket'
    });
  }
});

// @route   GET /api/support/categories
// @desc    Get support categories
// @access  Public
router.get('/categories', (req, res) => {
  try {
    const categories = [
      {
        id: 'technical',
        name: 'Technical Issues',
        description: 'Problems with the platform, bugs, or technical difficulties'
      },
      {
        id: 'billing',
        name: 'Billing & Payments',
        description: 'Payment issues, billing questions, or transaction problems'
      },
      {
        id: 'account',
        name: 'Account Management',
        description: 'Profile issues, verification problems, or account settings'
      },
      {
        id: 'orders',
        name: 'Orders & Shipping',
        description: 'Order-related issues, shipping problems, or delivery questions'
      },
      {
        id: 'general',
        name: 'General Inquiry',
        description: 'General questions or feedback about the platform'
      }
    ];

    res.json({
      success: true,
      data: { categories }
    });

  } catch (error) {
    console.error('Get support categories error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching support categories'
    });
  }
});

// @route   POST /api/support/feedback
// @desc    Submit general feedback
// @access  Private (Optional - can be public)
router.post('/feedback', [
  optionalAuth,
  body('type')
    .isIn(['bug_report', 'feature_request', 'improvement', 'compliment', 'complaint'])
    .withMessage('Invalid feedback type'),
  body('message')
    .trim()
    .isLength({ min: 10, max: 1000 })
    .withMessage('Feedback message must be between 10 and 1000 characters'),
  body('rating')
    .optional()
    .isInt({ min: 1, max: 5 })
    .withMessage('Rating must be between 1 and 5')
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

    const { type, message, rating } = req.body;

    // Create feedback record (in production, save to database)
    const feedback = {
      id: Date.now(),
      userId: req.user ? req.user._id : null,
      userName: req.user ? req.user.name : 'Anonymous',
      userEmail: req.user ? req.user.email : null,
      type,
      message,
      rating,
      createdAt: new Date()
    };

    // In production, you would save this to database and notify relevant teams

    res.status(201).json({
      success: true,
      message: 'Feedback submitted successfully. Thank you for helping us improve!',
      data: {
        feedback: {
          id: feedback.id,
          type: feedback.type,
          createdAt: feedback.createdAt
        }
      }
    });

  } catch (error) {
    console.error('Submit feedback error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while submitting feedback'
    });
  }
});

module.exports = router;
