# Retail POS API for Easypanel / any Docker host.
FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production

# Install only what the API needs at run time (no test tools, no embedded test database).
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
RUN npm ci --omit=dev -w @retail-pos/api --include-workspace-root=false && npm cache clean --force

COPY tsconfig.base.json ./
COPY packages/core packages/core
COPY apps/api/tsconfig.json apps/api/
COPY apps/api/src apps/api/src
COPY apps/api/migrations apps/api/migrations

# Never run as root inside the container.
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Tables are created/updated automatically on every start (migrations), then the server listens.
CMD ["node", "--import", "tsx", "apps/api/src/server.ts"]
