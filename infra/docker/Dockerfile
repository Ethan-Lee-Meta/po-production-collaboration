ARG NODE_IMAGE=node:22-bookworm-slim@sha256:f32b81066cde10a75dbac96646099533316d94bac4150c55da1636e1f0ffdc46
ARG PRODUCTION_BUILD_IMAGE=po-flow-production-build:missing
ARG APP_COMMIT_SHA=unknown

FROM ${PRODUCTION_BUILD_IMAGE} AS production-build

FROM ${NODE_IMAGE} AS runtime

ARG APP_COMMIT_SHA
ENV NODE_ENV=production
ENV APP_COMMIT_SHA=$APP_COMMIT_SHA
LABEL org.opencontainers.image.source="https://github.com/Ethan-Lee-Meta/po-production-collaboration"
LABEL org.opencontainers.image.revision=$APP_COMMIT_SHA
USER root
RUN rm -rf /opt/po-flow-api /opt/po-flow-worker /opt/po-flow-web
WORKDIR /opt/po-flow-api

COPY --from=production-build --chown=node:node /opt/po-flow-api ./
COPY --from=production-build --chown=node:node /opt/po-flow-worker /opt/po-flow-worker
COPY --from=production-build --chown=node:node /opt/po-flow-web /opt/po-flow-web
COPY --from=production-build /opt/po-flow-build-commit /opt/po-flow-build-commit
RUN set -eux; \
  test "$(cat /opt/po-flow-build-commit)" = "$APP_COMMIT_SHA"; \
  rm -f /opt/po-flow-build-commit

USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/api/v1/health/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]

CMD ["node", "dist/server.js"]
