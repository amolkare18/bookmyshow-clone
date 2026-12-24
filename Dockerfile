# The workspaces share one lockfile, but each stage installs only what it needs.
FROM node:24-bookworm-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/

FROM manifests AS web
RUN --mount=type=cache,target=/root/.npm npm ci --workspace client --no-audit --no-fund
COPY client/index.html client/vite.config.js client/
COPY client/src/ client/src/
RUN npm run build

FROM manifests AS runtime
RUN --mount=type=cache,target=/root/.npm npm ci --workspace server --omit=dev --no-audit --no-fund
COPY --from=web /app/client/dist client/dist
COPY database/ database/
COPY server/src/ server/src/
COPY server/scripts/setup.js server/scripts/
WORKDIR /app/server
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
USER node
EXPOSE 3000
CMD ["node", "--env-file-if-exists=.env", "src/server.js"]
