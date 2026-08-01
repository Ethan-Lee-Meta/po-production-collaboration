# syntax=docker/dockerfile:1.12
FROM node:22-bookworm-slim@sha256:f32b81066cde10a75dbac96646099533316d94bac4150c55da1636e1f0ffdc46 AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /workspace

RUN corepack enable && corepack prepare pnpm@11.18.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/tsconfig.json apps/api/tsconfig.build.json ./apps/api/
COPY packages/contracts/package.json packages/contracts/tsconfig.json packages/contracts/tsconfig.build.json ./packages/contracts/
COPY packages/database/package.json packages/database/tsconfig.json packages/database/tsconfig.build.json ./packages/database/
COPY packages/observability/package.json packages/observability/tsconfig.json packages/observability/tsconfig.build.json ./packages/observability/
RUN pnpm install --frozen-lockfile

COPY apps/api/src ./apps/api/src
COPY packages/contracts/src ./packages/contracts/src
COPY packages/database/src ./packages/database/src
COPY packages/database/drizzle ./packages/database/drizzle
COPY packages/observability/src ./packages/observability/src
RUN pnpm --filter @po-flow/api... build
RUN pnpm --filter @po-flow/api deploy --prod --legacy /opt/po-flow-api

FROM node:22-bookworm-slim@sha256:f32b81066cde10a75dbac96646099533316d94bac4150c55da1636e1f0ffdc46 AS runtime

ENV NODE_ENV=production
WORKDIR /opt/po-flow-api

COPY --from=build --chown=node:node /opt/po-flow-api ./

USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/api/v1/health/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]

CMD ["node", "dist/server.js"]
