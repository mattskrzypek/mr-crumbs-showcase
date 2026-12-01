# =============================================================================
# Mr. Crumbs — Hermes Live Voice Sidecar (Production Multi-Stage Node 24 Image)
# Build context: repository root (`.`) per docker-compose.yml
# =============================================================================

FROM node:24-slim AS builder
WORKDIR /app

COPY services/hermes-live-voice/package.json services/hermes-live-voice/package-lock.json* ./
RUN npm install --no-audit --no-fund

COPY services/hermes-live-voice/tsconfig.json ./
COPY services/hermes-live-voice/src ./src
RUN npm run build

FROM node:24-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV VOICE_PORT=8710
ENV VOICE_IDLE_TIMEOUT_SECONDS=240
ENV GEMINI_LIVE_MODEL=gemini-2.5-flash-native-audio-preview

COPY services/hermes-live-voice/package.json services/hermes-live-voice/package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

COPY --from=builder /app/dist ./dist

RUN chown -R node:node /app
USER node

EXPOSE 8710

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.VOICE_PORT || 8710) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]
