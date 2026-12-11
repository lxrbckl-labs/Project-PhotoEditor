# Build the site.
FROM node:24-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# Serve it with the library API. Node runs the TypeScript in server/ directly
# and has SQLite built in, so the image needs no packages. Runs as the
# non-root `node` user and listens on 8080; the library lives in /data.
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data DIST_DIR=/app/dist
COPY --from=build /app/dist ./dist
COPY server/api.ts server/auth.ts server/backup.ts server/library.ts server/main.ts ./server/
COPY shared/crc32.ts shared/marker.ts ./shared/
RUN mkdir -p /data /backup && chown node:node /data /backup
USER node
EXPOSE 8080
CMD ["node", "--disable-warning=ExperimentalWarning", "server/main.ts"]
