# =============================================================================
# Mr. Crumbs — Approval Gate (Production Multi-Stage Node 24 Image)
# Build context: repository root (`.`) per docker-compose.yml
# =============================================================================

FROM node:24-slim AS builder
WORKDIR /app

COPY services/approval-gate/package.json services/approval-gate/package-lock.json* ./
RUN npm install --no-audit --no-fund

COPY services/approval-gate/tsconfig.json ./
COPY services/approval-gate/src ./src
RUN npm run build

FROM node:24-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV APPROVAL_GATE_PORT=8700
ENV APPROVAL_DB_PATH=/data/approvals.sqlite
ENV APPROVAL_POLICY_PATH=/app/policy.yaml

COPY services/approval-gate/package.json services/approval-gate/package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

COPY --from=builder /app/dist ./dist
COPY services/approval-gate/policy.yaml ./policy.yaml

RUN mkdir -p /data && chown -R node:node /data /app
USER node

EXPOSE 8700

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.APPROVAL_GATE_PORT || 8700) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]
