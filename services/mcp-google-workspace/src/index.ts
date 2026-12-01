import { GoogleWorkspaceClient } from './google-api.js';
import { GoogleOAuthManager } from './oauth.js';
import { createGoogleWorkspaceServer } from './server.js';

const port = Number(process.env.MCP_GOOGLE_PORT ?? 8730);
const tokenPath = process.env.GOOGLE_OAUTH_TOKEN_PATH ?? '/data/google-tokens.json';

const oauth = new GoogleOAuthManager({
  tokenPath,
  clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
  clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
  redirectUri: process.env.GOOGLE_OAUTH_REDIRECT_URI,
});

const client = new GoogleWorkspaceClient(oauth);
const server = createGoogleWorkspaceServer(oauth, client);

server.listen(port, '0.0.0.0', async () => {
  const status = await oauth.getStatus();
  console.log(
    `[mcp-google-workspace] listening on 0.0.0.0:${port} (oauth_configured=${status.configured}, token_path=${status.token_path})`,
  );
  if (!status.configured) {
    console.warn(`[mcp-google-workspace] ${status.reason}`);
  }
});

const shutdown = (signal: string) => {
  console.log(`[mcp-google-workspace] received ${signal}, shutting down...`);
  server.close(() => process.exit(0));
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
