# Blogger OAuth setup (Phase 1)

Phase 1 connects to Blogger with OAuth 2.0 and verifies read-only access. It
does not create a draft, update a post or publish anything.

## Before you start

1. The app must be reachable at its final HTTPS URL, for example
   `https://traffic.yourdomain.com`.
2. `.env` must contain the correct `APP_URL`, `DASHBOARD_URL`, and
   `GOOGLE_REDIRECT_URI`.
3. You must know which Google account can manage
   `https://movieshubbdworld.blogspot.com/`.

The redirect URI used in Phase 1 is:

```text
https://YOUR-APP-DOMAIN/api/integrations/blogger/callback
```

## 1. Google Cloud project

1. Open <https://console.cloud.google.com/>.
2. Create a project or select an existing one.
3. Open **APIs & Services -> Library**.
4. Search for **Blogger API v3** and click **Enable**.

## 2. OAuth consent screen

1. Open **Google Auth Platform** (older consoles call it **OAuth consent
   screen**).
2. Configure the consent screen if asked:
   - User type: **External** for a personal Gmail account. **Internal** is fine
     only for a Google Workspace organization.
   - App name: `Traffic Booster`.
   - User support email: your email.
   - Developer contact email: your email.
3. If the app is in **Testing** mode, add your Google account under **Audience
   -> Test users**. A non-added test user cannot authorize the app.
4. Open **Data access** (or **Scopes**) and add:
   `https://www.googleapis.com/auth/blogger`
5. Save.

The single scope is enough to list blogs and read blog details. Phase 1 does
not request Gmail, Drive, Search Console, or Analytics scopes.

## 3. OAuth client

1. Open **Google Auth Platform -> Clients** (or **APIs & Services ->
   Credentials**).
2. Click **Create client**.
3. Application type: **Web application**.
4. Name: `Traffic Booster server`.
5. Under **Authorized redirect URIs**, add exactly:

   ```text
   https://YOUR-APP-DOMAIN/api/integrations/blogger/callback
   ```

   Replace `YOUR-APP-DOMAIN` with the real domain. It must match
   `GOOGLE_REDIRECT_URI` in `.env` exactly. No trailing slash.
6. Authorized JavaScript origins are not needed for this server-side flow.
7. Click **Create**. Copy the client ID and client secret.

## 4. Configure the server

In the server `.env`:

```dotenv
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
GOOGLE_REDIRECT_URI=https://YOUR-APP-DOMAIN/api/integrations/blogger/callback
```

Restart the Node.js app in cPanel. Then confirm the dashboard no longer shows
the "Google OAuth is not configured" notice.

Never commit `.env`, paste the client secret into the dashboard, or send the
secret in chat.

## 5. Connect the blog

1. Sign in to the Traffic Booster dashboard.
2. Register the website if it is not registered. Use
   `https://movieshubbdworld.blogspot.com/`.
3. Click **Connect Blogger**. Google opens its account chooser.
4. Choose the Google account that owns or can manage the blog.
5. Approve the Blogger access request.
6. Google returns to `/api/integrations/blogger/callback`.
7. The server checks the one-time state, exchanges the code, lists the blogs
   for that account, and compares each blog URL with the registered website.
8. On success, the browser returns to the dashboard with a green message.

The dashboard should show:

- Status: **Connected**
- Blogger blog ID: the ID returned by Google, not the blog name
- Last verified: current date and time
- Access: **Read-only in Phase 1**

Click **Test connection**. Expected message:

> Blogger connection is valid. Existing posts were not changed.

## 6. What is stored

The server stores one row in `integrations` for the site and provider
`blogger`. The OAuth token set is serialized as JSON, encrypted with AES-256-GCM,
and saved in `encrypted_tokens`. The browser and dashboard responses never
receive the tokens.

The encryption key is `TOKEN_ENCRYPTION_KEY` in `.env`. It must be 32 random
bytes encoded as base64 or hex. Keep a secure backup:

- Changing the key makes old tokens unreadable.
- If the key changes, click **Reconnect Blogger** to store a new token.
- Phase 1 has no automatic key-rotation routine. Rotate by reconnecting after
  changing the key.

## 7. Security behaviour

- OAuth `state` is 32 random bytes, stored only as a SHA-256 hash.
- State expires after 10 minutes and can be used once.
- The callback requires an active admin session that matches the user who
  started the flow.
- A refresh token is required. If Google does not return one, use
  `prompt=consent` (already sent) and retry. For an older grant, remove Traffic
  Booster access at <https://myaccount.google.com/permissions>, then connect
  again.
- If the Google account lists no blog matching the registered URL, nothing is
  saved as connected.

## 8. Error messages and fixes

| Dashboard reason | Likely cause | Fix |
| --- | --- | --- |
| `access_denied` | You clicked Cancel or did not approve access. | Click **Connect Blogger** again and approve. |
| `not_configured` | Client ID or secret missing from `.env`. | Add both values and restart the app. |
| `session` | Admin session ended or cookie was not sent on callback. | Sign in, then start the connection again in the same browser. |
| `state` | State expired, was reused, or the app restarted into a different session. | Click **Connect Blogger** again. |
| `no_refresh_token` | Google returned only a short-lived access token. | Remove the app grant in your Google account, then reconnect. |
| `no_matching_blog` | The chosen Google account cannot access the registered blog URL, or the URL differs. | Check the URL and choose the correct Google account. |
| `oauth_failed` | Google rejected the code exchange, redirect URI mismatch, or API is disabled. | Check the app log, Blogger API is enabled, and redirect URI matches exactly. |

## 9. Verify no website changes

Phase 1 calls only these Blogger API methods:

- `blogger.blogs.listByUser` during the callback.
- `blogger.blogs.get` during **Test connection**.

It never calls `posts.insert`, `posts.update`, `posts.publish` or
`posts.delete`. After connecting, open the Blogger dashboard and confirm your
post count, drafts and theme are unchanged.

## Official references

- Blogger API v3: <https://developers.google.com/blogger/docs/3.0/using>
- OAuth 2.0 for web server apps: <https://developers.google.com/identity/protocols/oauth2/web-server>
- Blogger API scopes: <https://developers.google.com/blogger/docs/3.0/using#auth>
