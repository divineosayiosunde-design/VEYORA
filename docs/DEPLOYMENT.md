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

## Separate Vercel frontend and Render API

The GitHub repository is `divineosayiosunde-design/VEYORA`, branch `main`.

### Vercel frontend

1. Import the GitHub repository as a single frontend project (do not import the backend as a Vercel service).
2. Set the project root directory to `frontend`; use the Vite preset and the default build command/output directory.
3. After the Render service is live, add `VITE_API_URL` with the API origin and `/api` suffix, for example `https://veyora-api.onrender.com/api`, then redeploy.

### Render backend

1. Create a Docker web service from the same repository and branch. Use the repository root as the Docker build context and `./Dockerfile` as the Dockerfile.
2. Attach a Render PostgreSQL database and use its internal connection string for `DATABASE_URL`.
3. Set `NODE_ENV=production`, `PORT=4000`, `MEDIA_UPLOAD_DIR=/app/data/uploads`, `JWT_SECRET` (at least 32 characters), `FRONTEND_URL` (the Vercel site's exact HTTPS origin), and `PUBLIC_API_URL` (the Render API's HTTPS origin). Keep secrets in Render's environment settings.
4. Set the Render health check path to `/api/health`. Apply Prisma migrations with the Docker start command already configured in the image.
5. Attach persistent storage mounted at `/app/data/uploads` before accepting user uploads. Without it, media files can disappear on restart or deploy.

Render's free web services do not support persistent disks and can spin down; free PostgreSQL expires after 30 days. Those free tiers are suitable for a temporary preview, not production. A persistent upload disk requires a paid Render web service. Verify current pricing and choose the plan before creating billable resources.
