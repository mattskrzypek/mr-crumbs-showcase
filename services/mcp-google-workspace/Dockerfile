FROM node:22-alpine AS builder
WORKDIR /app/services/mcp-google-workspace

COPY services/mcp-google-workspace/package.json ./
RUN npm install

COPY services/mcp-google-workspace/tsconfig.json ./
COPY services/mcp-google-workspace/src ./src
RUN npx tsc

FROM node:22-alpine AS runner
WORKDIR /app/services/mcp-google-workspace

ENV NODE_ENV=production
ENV MCP_GOOGLE_PORT=8730
ENV GOOGLE_OAUTH_TOKEN_PATH=/data/google-tokens.json

COPY --from=builder /app/services/mcp-google-workspace/package.json ./
COPY --from=builder /app/services/mcp-google-workspace/dist ./dist

RUN addgroup -S crumbs && adduser -S crumbs -G crumbs && mkdir -p /data && chown crumbs:crumbs /data
USER crumbs

EXPOSE 8730

CMD ["node", "dist/src/index.js"]
