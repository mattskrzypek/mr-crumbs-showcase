FROM node:22-alpine AS builder
WORKDIR /app/services/mcp-homeserver

COPY services/mcp-homeserver/package.json ./
RUN npm install

COPY services/mcp-homeserver/tsconfig.json ./
COPY services/mcp-homeserver/src ./src
RUN npx tsc

FROM node:22-alpine AS runner
WORKDIR /app/services/mcp-homeserver

ENV NODE_ENV=production
ENV MCP_HOMESERVER_PORT=8720
ENV DOCKER_PROXY_HOST=http://docker-socket-proxy:2375
ENV HOMESERVER_MAX_LOG_LINES=200

COPY --from=builder /app/services/mcp-homeserver/package.json ./
COPY --from=builder /app/services/mcp-homeserver/dist ./dist

RUN addgroup -S crumbs && adduser -S crumbs -G crumbs
USER crumbs

EXPOSE 8720

CMD ["node", "dist/src/index.js"]
