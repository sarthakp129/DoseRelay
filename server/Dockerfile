FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
WORKDIR /app/server
FROM base AS build
COPY server/ ./
# The JS driver client is generated locally. Schema changes use versioned SQL.
RUN --mount=type=secret,id=proxy_ca --mount=type=cache,target=/root/.npm \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm ci --ignore-scripts --no-fund --no-audit && \
    PRISMA_SCHEMA_ENGINE_BINARY=/bin/false npm run build && \
    npm prune --offline --omit=dev --omit=optional --ignore-scripts --no-audit && \
    mkdir /out && mv dist node_modules package.json sql /out/

FROM base AS runtime
# Runtime has no install tasks. Remove package managers and their dependency trees.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production SERVER_ADDRESS=0.0.0.0 NODE_OPTIONS="--import=./dist/tracing.js"
COPY --chown=node:node backend/src/main/resources/db/migration ../backend/src/main/resources/db/migration
COPY --chown=node:node --from=build /out/ ./
USER node
EXPOSE 8090
CMD ["node","dist/server.js"]

FROM runtime AS bundled
COPY --chown=node:node frontend/dist ./public
FROM bundled AS aws
COPY --chown=node:node rds.pem /app/rds.pem

FROM runtime AS local
