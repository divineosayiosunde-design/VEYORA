# Self-host deployment

## Docker deployment

The root `Dockerfile` builds the Vite frontend and TypeScript API into one Node image. Express serves the frontend and `/api` from the same origin. `compose.yaml` provides PostgreSQL and persistent volumes for the database and uploaded media.

1. Install Docker Engine or Docker Desktop.
2. Copy `.env.example` to `.env`.
3. Set a unique strong `POSTGRES_PASSWORD` and `JWT_SECRET` (32+ random characters). Keep `.env` out of source control. Use an alphanumeric password for the included compose URL, or percent-encode reserved characters.
4. For a local preview, the example origin values are already set. Run `docker compose -f compose.yaml up --build -d`.
5. For a public deployment, point a domain to the host, terminate HTTPS at a reverse proxy, and set `FRONTEND_URL` and `PUBLIC_API_URL` to the exact public HTTPS origin. Forward WebSocket upgrades to the app.
6. Confirm `/api/health` returns HTTP 200. The container runs `prisma migrate deploy` before starting the API.
7. Back up PostgreSQL and the uploaded-media volume. Store secrets in the host's secret manager, not in a committed file.

The backend rejects production startup without `DATABASE_URL`, a 32-character `JWT_SECRET`, or `FRONTEND_URL`. Checkout requires a server-side `PAYSTACK_SECRET_KEY`. Browser calls require HTTPS and may need TURN infrastructure. This deployment path has not been exercised in Docker in the current workstation because Docker Engine is not installed here.

## Hosted platforms

For a managed container host, deploy the root Dockerfile, attach persistent storage at `/app/data`, and provide the same production environment variables. Use a hosted PostgreSQL connection string with TLS where offered. Configure the host's health check as `/api/health`; allow WebSocket upgrades for Socket.IO. Keep at least one API instance when using local media storage. For multiple instances, replace local media with shared object storage before launch.

Email verification is intentionally disabled per product direction. Password-reset email and push delivery are not currently implemented.
