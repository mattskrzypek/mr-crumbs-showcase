import fs from 'node:fs/promises';
import path from 'node:path';

export interface StoredGoogleTokens {
  access_token?: string;
  refresh_token?: string;
  token_type?: string;
  scope?: string;
  expiry_date?: number; // epoch ms
}

export interface OAuthConfig {
  tokenPath: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  tokenEndpoint?: string;
}

export interface OAuthStatus {
  configured: boolean;
  token_path: string;
  has_refresh_token: boolean;
  reason?: string;
}

export class GoogleWorkspaceError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 500,
    public readonly code: string = 'GOOGLE_WORKSPACE_ERROR',
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'GoogleWorkspaceError';
  }
}

export class GoogleOAuthManager {
  private readonly tokenEndpoint: string;

  constructor(private readonly config: OAuthConfig) {
    this.tokenEndpoint = config.tokenEndpoint ?? 'https://oauth2.googleapis.com/token';
  }

  get tokenPath(): string {
    return this.config.tokenPath;
  }

  async readTokens(): Promise<StoredGoogleTokens | null> {
    try {
      const raw = await fs.readFile(this.config.tokenPath, 'utf8');
      if (!raw.trim()) return null;
      const parsed = JSON.parse(raw) as StoredGoogleTokens;
      if (typeof parsed !== 'object' || parsed === null) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  async getStatus(): Promise<OAuthStatus> {
    const tokens = await this.readTokens();
    if (!tokens || (!tokens.access_token && !tokens.refresh_token)) {
      return {
        configured: false,
        token_path: this.config.tokenPath,
        has_refresh_token: false,
        reason: `OAuth token file not found or empty at ${this.config.tokenPath}. See services/mcp-google-workspace/OAUTH_SETUP.md.`,
      };
    }

    return {
      configured: true,
      token_path: this.config.tokenPath,
      has_refresh_token: Boolean(tokens.refresh_token),
    };
  }

  async getValidAccessToken(): Promise<string> {
    const tokens = await this.readTokens();
    if (!tokens || (!tokens.access_token && !tokens.refresh_token)) {
      throw new GoogleWorkspaceError(
        `Google Workspace OAuth is not configured. Place valid tokens at ${this.config.tokenPath}.`,
        503,
        'OAUTH_NOT_CONFIGURED',
        {
          token_path: this.config.tokenPath,
          setup_guide: 'services/mcp-google-workspace/OAUTH_SETUP.md',
        },
      );
    }

    const now = Date.now();
    const isExpired =
      typeof tokens.expiry_date === 'number' && tokens.expiry_date <= now + 60_000;

    if (tokens.access_token && !isExpired) {
      return tokens.access_token;
    }

    if (!tokens.refresh_token) {
      throw new GoogleWorkspaceError(
        'Google OAuth access token is expired and no refresh_token is available. Re-run OAuth setup.',
        401,
        'OAUTH_TOKEN_EXPIRED',
        {
          token_path: this.config.tokenPath,
          setup_guide: 'services/mcp-google-workspace/OAUTH_SETUP.md',
        },
      );
    }

    if (!this.config.clientId || !this.config.clientSecret) {
      throw new GoogleWorkspaceError(
        'Cannot refresh Google OAuth token: GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are required.',
        503,
        'OAUTH_CLIENT_NOT_CONFIGURED',
      );
    }

    const params = new URLSearchParams({
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      refresh_token: tokens.refresh_token,
      grant_type: 'refresh_token',
    });

    const res = await fetch(this.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new GoogleWorkspaceError(
        `Failed to refresh Google OAuth token (HTTP ${res.status}): ${errText.slice(0, 300)}`,
        502,
        'OAUTH_REFRESH_FAILED',
      );
    }

    const refreshed = (await res.json()) as {
      access_token: string;
      expires_in?: number;
      token_type?: string;
      scope?: string;
    };

    const updated: StoredGoogleTokens = {
      ...tokens,
      access_token: refreshed.access_token,
      token_type: refreshed.token_type ?? tokens.token_type ?? 'Bearer',
      scope: refreshed.scope ?? tokens.scope,
      expiry_date: Date.now() + (refreshed.expires_in ?? 3600) * 1000,
    };

    try {
      await fs.mkdir(path.dirname(this.config.tokenPath), { recursive: true });
      await fs.writeFile(this.config.tokenPath, JSON.stringify(updated, null, 2), {
        mode: 0o600,
      });
    } catch {
      // Non-fatal if token file is mounted read-only; still return fresh access token
    }

    return refreshed.access_token;
  }
}
