# VEYORA

VEYORA is a social commerce and services marketplace built with React, TypeScript, Express, Prisma, PostgreSQL, and Socket.IO.

## Run locally

Requirements: Node.js 20.19+ and PostgreSQL.

1. Copy `.env.example` to `backend/.env`; set `DATABASE_URL` and a unique `JWT_SECRET` of at least 32 characters.
2. Install dependencies with `npm --prefix backend ci` and `npm --prefix frontend ci`.
3. Run `npm --prefix backend run db:generate` and `npm --prefix backend run db:migrate`.
4. Start the API with `npm --prefix backend run dev`.
5. Start the web app with `npm --prefix frontend run dev`.

Open `http://127.0.0.1:5173`. The API readiness endpoint is `http://localhost:4000/api/health`.

## Production build

Run `npm run build` from the project root to compile the API and create the optimized web bundle.

## Self-host with Docker

Docker Engine or Docker Desktop is required.

1. Copy `.env.example` to `.env`.
2. Set a strong `POSTGRES_PASSWORD` and a unique `JWT_SECRET`. Use an alphanumeric database password, or URL-encode reserved characters when configuring a hosted database URL.
3. Run `docker compose -f compose.yaml up --build -d`.
4. Open `http://localhost:4000`; check `http://localhost:4000/api/health`.

Compose runs PostgreSQL, applies Prisma migrations when the app starts, and keeps database and uploaded-media files in named volumes. Back up both volumes. For a public domain, set `FRONTEND_URL` and `PUBLIC_API_URL` to the exact HTTPS origin, terminate TLS at your reverse proxy, and use a managed or backed-up PostgreSQL database. Never use the example passwords or JWT secret in production. Do not commit `.env`.

## Implemented

- Registration and login with password hashing, JWT authentication, and auth rate limits. Email verification is deliberately excluded as requested.
- Responsive social dashboard with Home feed, Profile, Marketplace, Communities, Chat, notifications, Saved, and Archived posts.
- Posts with images and videos, likes, comments, save/archive/delete actions, member search, profiles, follow relationships, reviews, and password changes.
- Product and service listings, service requests and provider proposals, business profiles, storefront views, and basic analytics.
- PostgreSQL-backed conversations, real-time text, image, video, and voice-note messages, WebRTC voice/video signaling, notifications, and admin report review.
- Marketplace search and category/location/price filters, pagination, listing edit/delete, and saved product, service, and business collections.
- Paystack checkout and payment verification when a valid server-side key is configured.
- Public landing-page marketplace previews loaded from actual PostgreSQL listings.

## Deployment integrations

- `DATABASE_URL`, `JWT_SECRET`, `FRONTEND_URL`, `PUBLIC_API_URL`, and `MEDIA_UPLOAD_DIR` are required for production. The app exits if the database, JWT secret, or exact frontend origin is missing; `/api/health` checks the live database connection.
- `PAYSTACK_SECRET_KEY` is required for product checkout. Do not put it in frontend variables.
- Uploaded files are stored locally. A persistent disk/volume is required or uploads will be lost when an instance is replaced. For multi-instance production, use shared object storage; a Cloudinary signing endpoint exists, but the upload UI currently uses the local upload endpoint.
- Browser calls work best with HTTPS and may require a TURN relay on restrictive networks.
- Email verification remains intentionally disabled. Password-reset emails, push notifications, and SMTP delivery are not implemented.

## Known product gaps

This is a working application, but it does not yet meet every item in the supplied master brief. Business-linked catalogs and richer analytics, profile and business media workflows, complete onboarding and privacy controls, password-reset email, notification preferences and push delivery, community moderation, session revocation, and automated test suites remain unfinished. Email verification is intentionally excluded as requested. Do not advertise unfinished items as available.

## API and data docs

See `docs/API_DOCUMENTATION.md`, `docs/DATABASE_DOCUMENTATION.md`, `docs/INSTALLATION.md`, and `docs/DEPLOYMENT.md`. Database schema and versioned migrations live in `backend/prisma/`.
