# Google OAuth setup (Blogger, Search Console and GA4)

Phase 1 connects to Blogger with OAuth 2.0 and verifies read-only access. It
does not create a draft, update a post or publish anything. Phase 5 uses the
same Blogger connection for manual publishing: one post is created only after
you approve a draft and click Publish.

Phase 2 uses the same Google Cloud project and OAuth client for read-only
Search Console and Google Analytics 4 access. Section 10 covers those two
connections.

## Before you start

1. The app must be reachable at its final HTTPS URL, for example
   `https://traffic.yourdomain.com`.
2. `.env` must contain the correct `APP_URL`, `DASHBOARD_URL`, and
   `GOOGLE_REDIRECT_URI`.
3. You must know which Google account can manage
   `https://movieshubbdworld.blogspot.com/`.

The redirect URIs used by Traffic Booster are:

```text
https://YOUR-APP-DOMAIN/api/integrations/blogger/callback
https://YOUR-APP-DOMAIN/api/integrations/search-console/callback
https://YOUR-APP-DOMAIN/api/integrations/ga4/callback
```

Phase 1 needs the first one. Phase 2 needs the other two as well. They are built
from `APP_URL` in `.env`, so `APP_URL` must be the real HTTPS dashboard domain.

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

The Blogger scope is enough to list blogs and read blog details. It does not
request Gmail or Drive. Phase 2 adds two more read-only scopes (see section 10).

## 3. OAuth client

1. Open **Google Auth Platform -> Clients** (or **APIs & Services ->
   Credentials**).
2. Click **Create client**.
3. Application type: **Web application**.
4. Name: `Traffic Booster server`.
5. Under **Authorized redirect URIs**, add the Blogger callback now and the two
   Phase 2 callbacks (section 10) if you will connect Search Console and GA4:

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
- Access: **Read-only**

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

Traffic Booster calls these Blogger API methods:

- `blogger.blogs.listByUser` during the callback.
- `blogger.blogs.get` during **Test connection**.
- `blogger.posts.list` during **Import existing posts** (Phase 2, read-only:
bodies and images are not fetched).
- `blogger.posts.insert` during a **Phase 5 manual publish** only, after you
approve a draft and click Publish.

It never calls `posts.update`, `posts.patch`, `posts.publish` or
`posts.delete`. After connecting (and before you publish any draft), open the
Blogger dashboard and confirm your post count, drafts and theme are unchanged.

Phase 5 needs no new Google Cloud scope or redirect URI. The existing
`blogger` scope already allows the single manual insert call. Reconnect Blogger
only if you connected before and the connection is broken.

## 10. Phase 2: Search Console and Google Analytics 4

Both connections are read-only. They read reports and store daily rows in
MySQL. They never change your blog, your analytics settings or your ads.

### Enable the APIs

In the same Google Cloud project, open **APIs & Services -> Library** and
enable:

- **Google Search Console API**
- **Google Analytics Data API**
- **Google Analytics Admin API**

### Add the scopes

Open **Google Auth Platform -> Data access** (or **OAuth consent screen ->
Scopes**) and add:

```text
https://www.googleapis.com/auth/webmasters.readonly
https://www.googleapis.com/auth/analytics.readonly
```

### Add the redirect URIs

Open your OAuth client (**Google Auth Platform -> Clients**) and add these two
under **Authorized redirect URIs**:

```text
https://YOUR-APP-DOMAIN/api/integrations/search-console/callback
https://YOUR-APP-DOMAIN/api/integrations/ga4/callback
```

No `.env` change is needed: the app builds both URLs from `APP_URL`. After
saving the Google Cloud changes, restart the Node.js app if you changed
`GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET`.

### Connect Search Console

1. Add `https://movieshubbdworld.blogspot.com/` to Google Search Console as a
   URL-prefix or domain property and verify ownership.
2. In the Traffic Booster dashboard, open **Google integrations** and click
   **Connect Search Console**.
3. Choose the same Google account, then approve read-only access.
4. The server lists your Search Console properties and picks the one that
   matches the registered website. If none matches, nothing is saved as
   connected.
5. The dashboard shows the property URL. The first sync job is queued and runs
   when the cron worker starts (up to five minutes).

### Connect Google Analytics 4

1. Install the GA4 tag on the Blogger site (Blogger theme or Google Tag
   Manager) and confirm that GA4 receives data.
2. In the dashboard, click **Connect Google Analytics**.
3. The server lists your GA4 properties and reads each web data stream URL. It
   picks the property whose stream URL matches the registered website. If only
   one property exists, that property is used.
4. The dashboard shows the property name and ID. The first sync job is queued.

### Sync and verify

- Click **Test connection** on each card to check read-only access.
- Click **Sync now** to queue a refresh. The cron worker imports the last 90
days of daily rows per country.
- The cron worker also queues one sync per day for each connected provider.
- Check **Search & analytics** for clicks, impressions, CTR, position, sessions,
  users and pageviews by country. Target markets (US, GB, CA, AU) are shown
  first.

Search Console data is final after about two days, so syncs end two days before
today. GA4 syncs end yesterday.

### Phase 2 error messages

| Dashboard reason | Likely cause | Fix |
| --- | --- | --- |
| `no_matching_property` | No Search Console property or GA4 stream matches the website URL. | Add the site to Search Console or install the GA4 tag with the site URL, then connect again. |
| `oauth_failed` | Missing API, wrong redirect URI, or scope not allowed on the consent screen. | Enable the three APIs, add both redirect URIs and the two scopes, then retry. |
| Sync job completes with 0 rows | The property has no data in the last 90 days. | Check the property in Search Console or GA4, then sync again. |

## 11. Phase 3: keyword research and competitors

Phase 3 needs no new Google API, scope, redirect URI or `.env` value.

- The Search Console sync (`search_console.sync`) now also stores daily rows
  per query, page and country for the last 28 days, with the same
  `webmasters.readonly` scope. Query rows older than 90 days are removed.
- The keyword analysis (`research.analyze`) reads only stored rows from the
  local database. It makes no Google API call.
- Competitor research does not use Google at all. It reads public post lists
  (Blogger JSON feed, WordPress REST list, RSS feed or sitemap) of domains
  you add in the dashboard.

After the Phase 3 update, click **Sync now** on the Search Console card once so
query rows exist, wait for the cron worker, then click **Run analysis** in the
Keyword opportunities panel. After that the cron worker runs the analysis
automatically once a day while Search Console is connected.

## Official references

- Blogger API v3: <https://developers.google.com/blogger/docs/3.0/using>
- OAuth 2.0 for web server apps: <https://developers.google.com/identity/protocols/oauth2/web-server>
- Blogger API scopes: <https://developers.google.com/blogger/docs/3.0/using#auth>
