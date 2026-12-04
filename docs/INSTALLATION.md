# Installation

## Native development

1. Install Node.js 20.19+ and PostgreSQL.
2. Copy `.env.example` to `backend/.env` and set `DATABASE_URL` and a unique `JWT_SECRET` (32+ characters).
3. Run `npm --prefix backend ci` and `npm --prefix frontend ci`.
4. Run `npm --prefix backend run db:generate` and `npm --prefix backend run db:migrate`.
5. In separate terminals, run `npm --prefix backend run dev` and `npm --prefix frontend run dev`.
6. Open `http://127.0.0.1:5173`; API readiness is at `http://localhost:4000/api/health`.

For a self-hosted container setup, see `docs/DEPLOYMENT.md`.
