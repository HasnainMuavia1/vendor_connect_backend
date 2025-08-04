# VendorsConnect Backend API

A comprehensive backend API for the VendorsConnect platform - connecting entrepreneurs with vendors through mentors.

## Features

- **User Authentication & Management**: JWT-based authentication with role-based access control
- **Vendor Management**: Vendor profiles, product management, verification system
- **Mentor System**: Mentor profiles, vendor suggestions, entrepreneur connections
- **Real-time Chat**: WebSocket-based messaging system with file attachments
- **Order Management**: Bulk order processing, status tracking, document uploads
- **Reviews & Ratings**: Comprehensive review system with vendor responses
- **Notifications**: Real-time notifications for all platform activities
- **Admin Dashboard**: Complete admin panel for platform management
- **File Uploads**: Cloudinary integration for images and documents

## Tech Stack

- **Backend**: Node.js, Express.js
- **Database**: MongoDB with Mongoose ODM
- **Authentication**: JWT (JSON Web Tokens)
- **File Storage**: Cloudinary
- **Real-time Communication**: Socket.IO
- **Validation**: Express Validator
- **Security**: Helmet, CORS, Rate Limiting

## Installation

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd vendor_server
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Environment Setup**
   ```bash
   cp .env.example .env
   ```
   
   Update the `.env` file with your configuration:
   ```env
   # Database
   MONGODB_URI=mongodb://localhost:27017/vendorsconnect
   
   # JWT
   JWT_SECRET=your_super_secret_jwt_key_here
   JWT_EXPIRE=7d
   
   # Server
   PORT=5000
   NODE_ENV=development
   
   # Cloudinary
   CLOUDINARY_CLOUD_NAME=your_cloudinary_cloud_name
   CLOUDINARY_API_KEY=your_cloudinary_api_key
   CLOUDINARY_API_SECRET=your_cloudinary_api_secret
   ```

4. **Start the server**
   ```bash
   # Development
   npm run dev
   
   # Production
   npm start
   ```

## API Documentation

### Base URL
```
http://localhost:5000/api
```

### Authentication Endpoints

| Method | Endpoint | Description | Access |
|--------|----------|-------------|---------|
| POST | `/auth/register` | Register new user | Public |
| POST | `/auth/login` | User login | Public |
| GET | `/auth/me` | Get current user | Private |
| POST | `/auth/refresh` | Refresh JWT token | Private |
| POST | `/auth/change-password` | Change password | Private |

### User Management

| Method | Endpoint | Description | Access |
|--------|----------|-------------|---------|
| GET | `/users/profile` | Get user profile | Private |
| PUT | `/users/profile` | Update user profile | Private |
| POST | `/users/profile/image` | Upload profile image | Private |
| GET | `/users/:userId` | Get public user info | Public |

### Vendor Management

| Method | Endpoint | Description | Access |
|--------|----------|-------------|---------|
| GET | `/vendors` | List vendors with filters | Public |
| GET | `/vendors/:vendorId/store` | Get vendor store & products | Public |
| POST | `/vendors/store/products` | Add product | Private (Vendor) |
| PUT | `/vendors/store/products/:productId` | Update product | Private (Vendor) |
| DELETE | `/vendors/store/products/:productId` | Delete product | Private (Vendor) |
| POST | `/vendors/accept` | Accept vendor | Private (Entrepreneur) |
| POST | `/vendors/verify` | Upload verification docs | Private (Vendor) |

### Mentor System

| Method | Endpoint | Description | Access |
|--------|----------|-------------|---------|
| GET | `/mentors` | List mentors | Public |
| POST | `/mentors/suggest-vendor` | Suggest vendor | Private (Mentor) |
| GET | `/mentors/suggestions` | Get mentor's suggestions | Private (Mentor) |
| POST | `/mentors/connect` | Request mentor connection | Private (Entrepreneur) |
| POST | `/mentors/suggestions/:id/respond` | Respond to suggestion | Private (Entrepreneur) |

### Messaging System

| Method | Endpoint | Description | Access |
|--------|----------|-------------|---------|
| GET | `/messages/chats` | Get user's chats | Private |
| POST | `/messages/chats` | Create/get chat | Private |
| GET | `/messages/:chatId` | Get chat messages | Private |
| POST | `/messages` | Send message | Private |
| PUT | `/messages/:messageId` | Edit message | Private |
| DELETE | `/messages/:messageId` | Delete message | Private |

### Order Management

| Method | Endpoint | Description | Access |
|--------|----------|-------------|---------|
| POST | `/orders` | Create bulk order | Private (Entrepreneur) |
| GET | `/orders` | Get user's orders | Private |
| GET | `/orders/:orderId` | Get order details | Private |
| PUT | `/orders/:orderId/status` | Update order status | Private (Vendor) |
| POST | `/orders/:orderId/cancel` | Cancel order | Private |
| POST | `/orders/:orderId/documents` | Upload order documents | Private |

### Reviews & Ratings

| Method | Endpoint | Description | Access |
|--------|----------|-------------|---------|
| POST | `/reviews` | Submit review | Private (Entrepreneur) |
| GET | `/reviews/vendor/:vendorId` | Get vendor reviews | Public |
| POST | `/reviews/:reviewId/response` | Vendor response | Private (Vendor) |
| POST | `/reviews/:reviewId/helpful` | Mark as helpful | Private |
| GET | `/reviews/my-reviews` | Get user's reviews | Private |

### Notifications

| Method | Endpoint | Description | Access |
|--------|----------|-------------|---------|
| GET | `/notifications` | Get notifications | Private |
| PUT | `/notifications/:id/read` | Mark as read | Private |
| PUT | `/notifications/mark-all-read` | Mark all as read | Private |
| GET | `/notifications/unread-count` | Get unread count | Private |

### Admin Panel

| Method | Endpoint | Description | Access |
|--------|----------|-------------|---------|
| GET | `/admin/dashboard` | Admin dashboard stats | Private (Admin) |
| GET | `/admin/users` | List all users | Private (Admin) |
| PUT | `/admin/users/:id/status` | Update user status | Private (Admin) |
| GET | `/admin/vendors` | Vendor verification queue | Private (Admin) |
| PUT | `/admin/vendors/:id/verify` | Verify vendor | Private (Admin) |
| GET | `/admin/mentors` | Mentor verification queue | Private (Admin) |
| PUT | `/admin/mentors/:id/verify` | Verify mentor | Private (Admin) |

## WebSocket Events

### Connection
```javascript
// Client connects
socket.emit('join', userId);
socket.emit('join_chat', chatId);
```

### Messaging
```javascript
// Send message
socket.emit('send_message', {
  chatId: 'chat_id',
  text: 'message text',
  senderId: 'user_id'
});

// Receive message
socket.on('new_message', (data) => {
  // Handle new message
});
```

### Notifications
```javascript
// Receive notification
socket.on('new_notification', (data) => {
  // Handle notification
});
```

## Database Models

### User Roles
- **Entrepreneur**: Places orders, connects with mentors
- **Vendor**: Sells products, manages inventory
- **Mentor**: Suggests vendors to entrepreneurs
- **Admin**: Manages platform

### Key Collections
- `users`: User accounts and profiles
- `vendors`: Vendor-specific data and verification
- `mentors`: Mentor profiles and statistics
- `products`: Vendor products and inventory
- `orders`: Bulk purchase orders
- `chats`: Chat conversations
- `messages`: Chat messages
- `reviews`: Vendor reviews and ratings
- `notifications`: User notifications
- `vendorsuggestions`: Mentor suggestions

## Security Features

- JWT authentication with role-based access
- Password hashing with bcrypt
- Rate limiting on API endpoints
- CORS protection
- Helmet security headers
- Input validation and sanitization
- File upload restrictions

## Error Handling

All API responses follow this format:
```json
{
  "success": boolean,
  "message": "string",
  "data": object,
  "errors": array
}
```

## Development

### Running Tests
```bash
npm test
```

### Code Structure
```
├── models/          # Database models
├── routes/          # API route handlers
├── middleware/      # Custom middleware
├── config/          # Configuration files
├── server.js        # Main server file
└── package.json     # Dependencies
```

### Adding New Features
1. Create model in `models/`
2. Add routes in `routes/`
3. Update `server.js` to include routes
4. Add validation middleware
5. Update documentation

## Deployment

### Environment Variables
Ensure all required environment variables are set in production:
- `MONGODB_URI`: Production MongoDB connection string
- `JWT_SECRET`: Strong secret key
- `CLOUDINARY_*`: Cloudinary credentials
- `NODE_ENV=production`

### Production Considerations
- Use MongoDB Atlas or similar managed database
- Set up proper logging
- Configure reverse proxy (nginx)
- Enable SSL/TLS
- Set up monitoring and alerts

## Support

For support and questions, please contact the development team or create an issue in the repository.

## License

This project is licensed under the MIT License.
