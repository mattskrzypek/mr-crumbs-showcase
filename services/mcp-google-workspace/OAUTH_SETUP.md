# Google Workspace OAuth Setup Guide (`mcp-google-workspace`)

This guide walks through configuring Google Cloud OAuth 2.0 credentials and generating `/data/google-tokens.json` so Mr. Crumbs can access Gmail, Google Calendar, and Google Drive through `approval-gate`.

> **Security note**: Never commit `google-tokens.json` or `.env` to Git. Keep `google-tokens.json` inside the persistent `google-mcp-data` volume with `chmod 600`.

---

## 1. Create a Google Cloud Project & Enable APIs

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project (e.g., `mr-crumbs-personal`) or select an existing personal project.
3. Go to **APIs & Services → Library** and enable:
   - **Gmail API**
   - **Google Calendar API**
   - **Google Drive API**

---

## 2. Configure the OAuth Consent Screen

1. Go to **APIs & Services → OAuth consent screen**.
2. Choose **External** (for a personal Gmail account) and click **Create**.
3. Fill in:
   - App name: `Mr. Crumbs`
   - User support email & Developer contact email: your email address
4. Under **Scopes**, add the minimal required scopes:
   - `https://www.googleapis.com/auth/gmail.readonly` (list/read messages)
   - `https://www.googleapis.com/auth/gmail.compose` (create drafts & send messages — gated by `approval-gate`)
   - `https://www.googleapis.com/auth/calendar` (list/create/update/delete events — writes gated by `approval-gate`)
   - `https://www.googleapis.com/auth/drive.readonly` (search files & read metadata)
5. Under **Test users**, add your own Google account email address.
6. Leave the app in **Testing** mode (sufficient for personal use; note that refresh tokens in Testing mode expire after 7 days unless you publish or use a Google Workspace Internal app).

---

## 3. Create OAuth 2.0 Client Credentials

1. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Application type: **Desktop app** (or **Web application** with redirect URI `http://localhost:8739/callback`).
3. Name: `Mr. Crumbs MCP`.
4. Copy the **Client ID** and **Client Secret** into your `.env` file on Homeserver:

```env
GOOGLE_OAUTH_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_SECRET=your-client-secret
GOOGLE_OAUTH_REDIRECT_URI=http://localhost:8739/callback
GOOGLE_OAUTH_TOKEN_PATH=/data/google-tokens.json
```

---

## 4. Generate `google-tokens.json`

Run the following one-time Node.js helper on your local machine (replace the env vars with your values):

```bash
export GOOGLE_OAUTH_CLIENT_ID="your-client-id.apps.googleusercontent.com"
export GOOGLE_OAUTH_CLIENT_SECRET="your-client-secret"
export GOOGLE_OAUTH_REDIRECT_URI="http://localhost:8739/callback"
```

1. Open this authorization URL in your browser (URL-encoded scopes):
   ```text
   https://accounts.google.com/o/oauth2/v2/auth?client_id=YOUR_CLIENT_ID&redirect_uri=http%3A%2F%2Flocalhost%3A8739%2Fcallback&response_type=code&access_type=offline&prompt=consent&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fgmail.readonly%20https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fgmail.compose%20https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcalendar%20https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive.readonly
   ```
2. Approve the consent prompt. Your browser will redirect to `http://localhost:8739/callback?code=...`. Copy the `code` query parameter.
3. Exchange the authorization code for tokens:

```bash
curl -s -X POST https://oauth2.googleapis.com/token \
  -d "code=PASTE_CODE_HERE" \
  -d "client_id=${GOOGLE_OAUTH_CLIENT_ID}" \
  -d "client_secret=${GOOGLE_OAUTH_CLIENT_SECRET}" \
  -d "redirect_uri=${GOOGLE_OAUTH_REDIRECT_URI}" \
  -d "grant_type=authorization_code" \
  > google-tokens.json
```

4. Verify `google-tokens.json` contains both `access_token` and `refresh_token`.

---

## 5. Install `google-tokens.json` on Homeserver

Copy `google-tokens.json` into the `google-mcp-data` volume (or bind-mounted host path) at `/data/google-tokens.json`:

```bash
docker cp google-tokens.json mr-crumbs-mcp-google-workspace:/data/google-tokens.json
docker exec -u 0 mr-crumbs-mcp-google-workspace chmod 600 /data/google-tokens.json
rm google-tokens.json
```

Verify health:

```bash
docker exec mr-crumbs-mcp-google-workspace wget -qO- http://localhost:8730/health
```

You should see `"oauth_configured": true`.
