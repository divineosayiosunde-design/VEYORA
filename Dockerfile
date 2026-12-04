FROM node:22-alpine AS frontend-build
WORKDIR /build/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
ENV VITE_API_URL=/api
RUN npm run build

FROM node:22-alpine AS backend-build
RUN apk add --no-cache openssl
WORKDIR /build/backend
COPY backend/package*.json ./
RUN npm ci
COPY backend/prisma ./prisma
RUN npx prisma generate
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build

FROM node:22-alpine AS production
RUN apk add --no-cache openssl
ENV NODE_ENV=production PORT=4000 MEDIA_UPLOAD_DIR=/app/data/uploads
WORKDIR /app/backend
COPY --from=backend-build /build/backend/package.json ./package.json
COPY --from=backend-build /build/backend/node_modules ./node_modules
COPY --from=backend-build /build/backend/prisma ./prisma
COPY --from=backend-build /build/backend/dist ./dist
COPY --from=frontend-build /build/frontend/dist ./public
RUN mkdir -p /app/data/uploads && chown -R node:node /app
USER node
VOLUME ["/app/data"]
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server.js"]
