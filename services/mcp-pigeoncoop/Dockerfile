FROM node:22-alpine AS builder
WORKDIR /app/services/mcp-pigeoncoop

COPY services/mcp-pigeoncoop/package.json ./
RUN npm install

COPY services/mcp-pigeoncoop/tsconfig.json ./
COPY services/mcp-pigeoncoop/src ./src
RUN npx tsc

FROM node:22-alpine AS runner
WORKDIR /app/services/mcp-pigeoncoop

ENV NODE_ENV=production
ENV MCP_PIGEONCOOP_PORT=8720
ENV DOCKER_PROXY_HOST=http://docker-socket-proxy:2375
ENV PIGEONCOOP_MAX_LOG_LINES=200

COPY --from=builder /app/services/mcp-pigeoncoop/package.json ./
COPY --from=builder /app/services/mcp-pigeoncoop/dist ./dist

RUN addgroup -S crumbs && adduser -S crumbs -G crumbs
USER crumbs

EXPOSE 8720

CMD ["node", "dist/src/index.js"]
