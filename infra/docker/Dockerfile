ARG NODE_IMAGE=node:22-bookworm-slim@sha256:f32b81066cde10a75dbac96646099533316d94bac4150c55da1636e1f0ffdc46
ARG APP_COMMIT_SHA=unknown

FROM ${NODE_IMAGE} AS build

ARG APP_COMMIT_SHA
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV NODE_OPTIONS=--dns-result-order=ipv4first
USER root
RUN rm -rf /opt/po-flow-api /opt/po-flow-worker /opt/po-flow-web
WORKDIR /workspace

RUN set -eux; \
  attempt=1; \
  until npm install --global --registry=https://registry.npmjs.org \
    pnpm@11.18.0 --ignore-scripts --no-audit --no-fund; do \
    if [ "$attempt" -ge 5 ]; then \
      echo "pnpm bootstrap failed after $attempt attempts" >&2; \
      exit 1; \
    fi; \
    sleep_seconds=$((attempt * 5)); \
    echo "pnpm bootstrap failed; retrying in ${sleep_seconds}s (attempt $((attempt + 1))/5)" >&2; \
    sleep "$sleep_seconds"; \
    attempt=$((attempt + 1)); \
  done; \
  pnpm --version

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/tsconfig.json apps/api/tsconfig.build.json ./apps/api/
COPY apps/web/package.json apps/web/tsconfig.json apps/web/tsconfig.build.json ./apps/web/
COPY apps/worker/package.json apps/worker/tsconfig.json apps/worker/tsconfig.build.json ./apps/worker/
COPY packages/contracts/package.json packages/contracts/tsconfig.json packages/contracts/tsconfig.build.json ./packages/contracts/
COPY packages/database/package.json packages/database/tsconfig.json packages/database/tsconfig.build.json ./packages/database/
COPY packages/document-engine/package.json packages/document-engine/tsconfig.json packages/document-engine/tsconfig.build.json ./packages/document-engine/
COPY packages/domain/package.json packages/domain/tsconfig.json packages/domain/tsconfig.build.json ./packages/domain/
COPY packages/file-security/package.json packages/file-security/tsconfig.json packages/file-security/tsconfig.build.json ./packages/file-security/
COPY packages/file-storage/package.json packages/file-storage/tsconfig.json packages/file-storage/tsconfig.build.json ./packages/file-storage/
COPY packages/observability/package.json packages/observability/tsconfig.json packages/observability/tsconfig.build.json ./packages/observability/
COPY packages/operations/package.json packages/operations/tsconfig.json packages/operations/tsconfig.build.json ./packages/operations/
COPY packages/po-parsers/package.json packages/po-parsers/tsconfig.json packages/po-parsers/tsconfig.build.json ./packages/po-parsers/
ARG NPM_REGISTRY=https://registry.npmjs.org
RUN set -eux; \
  attempt=1; \
  until pnpm install --frozen-lockfile --registry="$NPM_REGISTRY"; do \
    if [ "$attempt" -ge 5 ]; then \
      echo "pnpm install failed after $attempt attempts" >&2; \
      exit 1; \
    fi; \
    sleep_seconds=$((attempt * 5)); \
    echo "pnpm install failed; retrying in ${sleep_seconds}s (attempt $((attempt + 1))/5)" >&2; \
    sleep "$sleep_seconds"; \
    attempt=$((attempt + 1)); \
  done

COPY apps/api/src ./apps/api/src
COPY apps/web/index.html apps/web/translations.html apps/web/build.mjs apps/web/clean.mjs ./apps/web/
COPY apps/web/src ./apps/web/src
COPY apps/worker/clean.mjs ./apps/worker/clean.mjs
COPY apps/worker/src ./apps/worker/src
COPY packages/contracts/src ./packages/contracts/src
COPY packages/database/src ./packages/database/src
COPY packages/database/drizzle ./packages/database/drizzle
COPY packages/document-engine/src ./packages/document-engine/src
COPY packages/domain/src ./packages/domain/src
COPY packages/file-security/src ./packages/file-security/src
COPY packages/file-storage/src ./packages/file-storage/src
COPY packages/observability/src ./packages/observability/src
COPY packages/operations/src ./packages/operations/src
COPY packages/po-parsers/src ./packages/po-parsers/src
RUN pnpm --filter @po-flow/api... build
RUN pnpm --filter @po-flow/web... build
RUN printf '{"commit":"%s"}\n' "$APP_COMMIT_SHA" > /workspace/apps/web/dist/release.json
RUN pnpm --filter @po-flow/worker... build
RUN pnpm --filter @po-flow/api deploy --prod --legacy /opt/po-flow-api
RUN pnpm --filter @po-flow/worker deploy --prod --legacy /opt/po-flow-worker

FROM ${NODE_IMAGE} AS runtime

ARG APP_COMMIT_SHA
ENV NODE_ENV=production
ENV APP_COMMIT_SHA=$APP_COMMIT_SHA
LABEL org.opencontainers.image.source="https://github.com/Ethan-Lee-Meta/po-production-collaboration"
LABEL org.opencontainers.image.revision=$APP_COMMIT_SHA
USER root
RUN rm -rf /opt/po-flow-api /opt/po-flow-worker /opt/po-flow-web
WORKDIR /opt/po-flow-api

COPY --from=build --chown=node:node /opt/po-flow-api ./
COPY --from=build --chown=node:node /opt/po-flow-worker /opt/po-flow-worker
COPY --from=build --chown=node:node /workspace/apps/web/dist /opt/po-flow-web

USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/api/v1/health/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]

CMD ["node", "dist/server.js"]
