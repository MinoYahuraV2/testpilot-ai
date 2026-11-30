# syntax=docker/dockerfile:1
# Build context: repository root (see docker-compose.yml).
FROM node:26.13.0-slim AS base
RUN npm install -g pnpm@10.34.9 && npm cache clean --force
WORKDIR /repo

# ---- build: install workspace, generate Prisma client, compile API ----------
FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @testpilot/api build \
 && pnpm --filter @testpilot/api deploy --legacy --prod /out

# ---- migrate: one-shot `prisma migrate deploy` (compose service "migrate") ---
FROM build AS migrate
CMD ["pnpm", "db:deploy"]

# ---- api: runtime image for the HTTP API and the worker -----------------------
FROM node:26.13.0-slim AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out/package.json ./package.json
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/api/dist ./dist
RUN mkdir -p /app/storage && chown node:node /app/storage
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
