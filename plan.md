
# VendorsConnect Development Plan

This plan is structured in **two phases**:
1. **Backend (Node.js, Express.js, MongoDB)** – Build APIs and database first.
2. **Frontend (React.js Web, React Native Mobile)** – Consume the APIs from backend.

---

## BACKEND DEVELOPMENT (Phase 1 - Priority)
The backend will be built first. It will provide RESTful APIs and WebSocket endpoints for all core functionalities.

### 1. Authentication & User Management
- **APIs**
  - `POST /api/auth/register` → Register entrepreneur/vendor/mentor/admin  
    **Request:** `{name, email, password, role}`  
    **Response:** `201 Created`, `{userId, token}`
  - `POST /api/auth/login` → Login with email/password  
    **Request:** `{email, password}`  
    **Response:** `200 OK`, `{token, userInfo}`
  - `GET /api/users/profile` → Fetch profile (JWT required)  
  - `PUT /api/users/profile` → Update profile details

- **Database Collections**
  - `users`: `{_id, name, email, role, passwordHash, contact, location, cnic, businessName, status, createdAt}`

---

### 2. Vendor Management & Store
- **APIs**
  - `GET /api/vendors` → List vendors (filters: `industry, location, rating, MOQ`)
  - `GET /api/vendors/:vendorId/store` → Fetch vendor's store & products
  - `POST /api/vendors/store/products` → Vendor adds product  
    **Request:** `{title, description, price, category, MOQ, stock}`
  - `PUT /api/vendors/store/products/:productId` → Update product  
  - `DELETE /api/vendors/store/products/:productId` → Remove product
  - `POST /api/vendors/verify` → Upload verification docs

- **Database Collections**
  - `vendors`: `{_id, userId, industry, verified, rating}`
  - `products`: `{_id, vendorId, title, description, price, MOQ, category, stock, createdAt}`

---

### 3. Mentor Vendor Suggestion
- **APIs**
  - `POST /api/mentors/suggest-vendor`  
    **Request:** `{mentorId, entrepreneurId, vendorId}`
    - Saves suggestion & triggers notification.
  - `POST /api/vendors/accept`  
    **Request:** `{entrepreneurId, vendorId}`  
    - Enables chat & store access between entrepreneur & vendor.

- **Database Collections**
  - `vendorSuggestions`: `{_id, mentorId, entrepreneurId, vendorId, status (pending/accepted), createdAt}`

---

### 4. Messaging System (Conditional Access)
- **APIs**
  - WebSocket Endpoint: `/ws/messages`
  - REST Endpoint:  
    - `GET /api/messages/:chatId` → Retrieve history  
    - `POST /api/messages` → Send message  

- **Chat Rules**
  - Mentor ↔ Vendor → Always allowed
  - Mentor ↔ Entrepreneur → Always allowed
  - Entrepreneur ↔ Vendor → Only after vendor acceptance

- **Database Collections**
  - `chats`: `{_id, participants: [userIds], type (mentor-vendor, mentor-entrepreneur, entrepreneur-vendor), createdAt}`
  - `messages`: `{_id, chatId, senderId, text, attachments[], timestamp}`

---

### 5. Orders (Bulk Purchase)
- **APIs**
  - `POST /api/orders` → Entrepreneur places bulk order  
    **Request:** `{entrepreneurId, vendorId, items: [{productId, quantity}], totalPrice}`
  - `GET /api/orders/:orderId` → View order
  - `PUT /api/orders/:orderId/status` → Vendor accepts/rejects order  

- **Database Collections**
  - `orders`: `{_id, entrepreneurId, vendorId, items[], status (pending, accepted, rejected, completed), createdAt}`

---

### 6. Reviews & Ratings
- **APIs**
  - `POST /api/vendors/reviews` → Submit review  
    **Request:** `{vendorId, rating, reviewText}`
  - `GET /api/vendors/reviews/:vendorId` → Fetch vendor reviews  

- **Database Collections**
  - `reviews`: `{_id, vendorId, entrepreneurId, rating, reviewText, createdAt}`

---

### 7. Mentorship Module
- **APIs**
  - `GET /api/mentors` → List mentors with filters (industry, experience)
  - `POST /api/mentors/connect` → Entrepreneur requests mentor connection

- **Database Collections**
  - `mentors`: `{_id, userId, expertiseAreas, experienceYears}`

---

### 8. Notifications
- **APIs**
  - `GET /api/notifications` → Fetch user notifications  
  - Triggered by vendor suggestions, chat requests, vendor acceptance, order updates

- **Database Collections**
  - `notifications`: `{_id, userId, type, content, read, createdAt}`

---

### 9. Support System
- **APIs**
  - `GET /api/support/faqs` → Fetch FAQs
  - `POST /api/support/contact` → Submit ticket

- **Database Collections**
  - `faqs`: `{_id, question, answer}`
  - `supportTickets`: `{_id, userId, message, status}`

---

### 10. Admin Dashboard APIs
- **APIs**
  - `GET /api/admin/users` → List all users  
  - `PUT /api/admin/users/:id/block` → Block user  
  - `GET /api/admin/vendors` → Vendor verification queue  
  - `PUT /api/admin/vendors/:id/verify` → Verify vendor

---

### External Integrations
- **Google Maps API** → Vendor location filters  
- **SendGrid/Twilio** → Email/SMS notifications  
- **WebSocket Server** → Messaging & live notifications  

---

## FRONTEND DEVELOPMENT (Phase 2 - After Backend Completion)
Frontend will strictly consume the defined backend APIs. **No mock data or hallucinations allowed**.

### Core Pages (with API mapping):
1. **Authentication Pages**
   - Register/Login UI → `/api/auth/*`

2. **Dashboard (Role-Based)**
   - Entrepreneur: Vendor search, mentor connect, vendor suggestions
   - Vendor: Store management, orders, chats
   - Mentor: Suggest vendors, mentor connections

3. **Vendor Store & Products**
   - Fetch store: `/api/vendors/:id/store`
   - CRUD products: `/api/vendors/store/products`

4. **Mentor Suggestions**
   - Send suggestion: `/api/mentors/suggest-vendor`
   - Accept vendor: `/api/vendors/accept`

5. **Chat System**
   - WebSocket: `/ws/messages`
   - Chat UI linked with chat rules (role checks before enabling chat)

6. **Bulk Orders**
   - Place order: `/api/orders`
   - Order updates: `/api/orders/:id/status`

7. **Reviews**
   - Submit review: `/api/vendors/reviews`
   - Fetch reviews: `/api/vendors/reviews/:vendorId`

8. **Notifications**
   - Fetch notifications: `/api/notifications`

9. **Support**
   - FAQs: `/api/support/faqs`
   - Contact: `/api/support/contact`

---

## DEVELOPMENT ORDER (MANDATORY)
1. **Backend Core Setup** (User, Vendor, Mentor Models + Auth APIs)
2. Vendor Store & Product APIs  
3. Mentor Vendor Suggestion APIs  
4. Chat System (WebSocket)  
5. Orders (Bulk Purchase) APIs  
6. Notifications System  
7. Reviews & Ratings APIs  
8. Admin APIs  
9. Frontend UI Components  
10. API Integration with Backend

---

This sequence **ensures backend completion before frontend** to prevent inconsistencies.
