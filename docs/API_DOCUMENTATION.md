# API

Base URL: http://localhost:4000/api. Authenticated calls use Authorization: Bearer <token>. JSON errors include an error field.

- GET /api/health
- POST /api/auth/register; POST /api/auth/login
- GET /api/feed; POST /api/posts
- POST /api/posts/:id/like; POST /api/posts/:id/comments
- GET /api/products; POST /api/products
- GET /api/services; POST /api/services
- GET /api/communities; POST /api/communities; POST /api/communities/:id/join
- GET /api/communities/:id/posts; POST /api/communities/:id/posts (members only)
- GET /api/conversations; POST /api/conversations with {username}
- GET /api/conversations/:id/messages; POST /api/conversations/:id/messages with {body}

Socket.IO clients pass the JWT in handshake auth, join an authorized room using conversation:join, and send {conversationId, body} through message:send. Sender identity is derived from the token; the server verifies conversation membership before persistence and broadcast.

## Additional platform endpoints

Authenticated routes also cover profile editing, member discovery and follows, saved posts, reviews, notifications, service requests and proposals, order checkout, payment verification, media uploads, and reports. Administrative report and overview endpoints require a persisted user role of admin. Paystack and Cloudinary routes return a configuration error when their secrets are absent.

Paystack checkout: POST /api/orders with {productId} initializes a real Paystack transaction and returns authorizationUrl. GET /api/payments/verify/:reference checks the transaction server-side before updating order status.

Cloudinary upload signing: POST /api/media/sign returns a signed upload credential for the fixed VEYORA folder. The API does not return the Cloudinary secret.

Service requests: POST /api/services/:id/requests; GET /api/service-requests; PATCH /api/service-requests/:id/proposal; PATCH /api/service-requests/:id/status.

Reviews: GET/POST /api/members/:id/reviews. A member can submit one review per target and update it.

Business storefronts: GET/POST /api/businesses, GET /api/businesses/:username, PATCH/DELETE /api/businesses/:id, GET /api/businesses/:id/analytics. Writes and analytics are owner-restricted.
Password changes: PATCH /api/me/password requires {currentPassword,newPassword}; current password is checked and the replacement must be at least 10 characters.
Product and service listing search accepts q as a query parameter.

Image upload flow: POST /api/media/sign for signed Cloudinary parameters, upload the file directly from the browser to Cloudinary, then submit the returned secure URL in a post/product/service payload. Browser validates image type and size (10 MB maximum).

Media upload: POST /api/media/upload (authenticated multipart field named file). Accepts JPG, PNG, WebP, GIF images (10 MB maximum) and MP4, WebM, MOV videos (100 MB maximum), returning {url,mediaType,mimeType,size}. The returned URL can be sent as imageUrl or videoUrl when creating a post, product, or service. Files are stored under MEDIA_UPLOAD_DIR (default uploads) and served from /uploads. Configure a persistent mounted disk and PUBLIC_API_URL in production.


## Public discovery

- `GET /api/public/discovery` returns up to nine recent available product and service listings for the public landing page.

## Chat attachments

- `POST /api/conversations/:id/messages` accepts `body` and optional uploaded `imageUrl`, `videoUrl`, or `audioUrl`. At least text or one attachment is required. The API checks conversation membership and emits the saved message to the conversation room. Upload the file first with the authenticated `/api/media/upload` endpoint.
