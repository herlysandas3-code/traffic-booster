"use client";

import {
  useCallback,
  useEffect,
  useState,
  type FormEvent
} from "react";
import { useRouter } from "next/navigation";
import BrandMark from "@/components/BrandMark";
import { api, API_BASE, ApiError } from "@/lib/api";
import type {
  Overview,
  SiteTestResult,
  User
} from "@/lib/types";

type Notice = {
  tone: "success" | "error" | "info";
  text: string;
};

const OAUTH_ERRORS: Record<string, string> = {
  access_denied: "Google access was denied. Blogger was not connected.",
  denied: "Google access was denied. Blogger was not connected.",
  google_error: "Google did not complete the authorization. Please try again.",
  not_configured: "Google OAuth is not configured on the server yet.",
  session: "Your admin session ended before the callback arrived. Sign in and try again.",
  state: "The connection request expired or was already used. Start the connection again.",
  site_missing: "The registered website could not be found. Register it and try again.",
  no_refresh_token:
    "Google did not return a long-lived token. Remove Traffic Booster access from your Google account, then connect again.",
  no_matching_blog:
    "No Blogger blog under this Google account matched the registered website URL. Check the URL and the Google account you choose.",
  oauth_failed: "Blogger could not be connected. Check the server log and try again."
};

function formatDate(value: string | null | undefined): string {
  if (!value) {
    return "Not yet";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Not available";
  }
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function formatJobStatus(status: string): string {
  if (!status) {
    return "Unknown";
  }
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [origin, setOrigin] = useState("");

  const [siteName, setSiteName] = useState("MoviesHub BD World");
  const [siteUrl, setSiteUrl] = useState(
    "https://movieshubbdworld.blogspot.com/"
  );
  const [savingSite, setSavingSite] = useState(false);
  const [testing, setTesting] = useState(false);
  const [queuing, setQueuing] = useState(false);

  const loadOverview = useCallback(async () => {
    const result = await api<Overview>("/api/overview");
    setData(result);
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);

    const params = new URLSearchParams(window.location.search);
    const bloggerResult = params.get("blogger");
    if (bloggerResult === "connected") {
      setNotice({
        tone: "success",
        text: "Blogger is connected in read-only test mode. No posts were changed."
      });
    } else if (bloggerResult === "error") {
      const reason = params.get("reason") || "oauth_failed";
      setNotice({
        tone: "error",
        text: OAUTH_ERRORS[reason] || OAUTH_ERRORS.oauth_failed
      });
    }
    if (bloggerResult) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const me = await api<{ user: User }>("/api/auth/me");
        if (!active) {
          return;
        }
        setUser(me.user);
        const overview = await api<Overview>("/api/overview");
        if (active) {
          setData(overview);
        }
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 401) {
          router.replace("/login/");
          return;
        }
        if (active) {
          setError(
            caught instanceof ApiError
              ? caught.message
              : "Could not load the dashboard. Please try again."
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [router]);

  async function handleRefresh() {
    setRefreshing(true);
    setError("");
    try {
      await loadOverview();
      setNotice({ tone: "info", text: "Dashboard data refreshed." });
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Could not refresh the dashboard."
      );
    } finally {
      setRefreshing(false);
    }
  }

  async function handleRegisterSite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingSite) {
      return;
    }

    setSavingSite(true);
    setError("");
    try {
      await api("/api/sites", {
        method: "POST",
        body: JSON.stringify({ name: siteName, websiteUrl: siteUrl })
      });
      await loadOverview();
      setNotice({
        tone: "success",
        text: "Website registered. You can connect Blogger now."
      });
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "Could not register the website."
      });
    } finally {
      setSavingSite(false);
    }
  }

  async function handleTestBlogger() {
    setTesting(true);
    setNotice(null);
    try {
      const result = await api<SiteTestResult>(
        "/api/integrations/blogger/test",
        { method: "POST" }
      );
      setNotice({ tone: "success", text: result.message });
      await loadOverview();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "Blogger connection test failed."
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleQueueTest() {
    setQueuing(true);
    setNotice(null);
    try {
      const result = await api<{ jobId: number; message: string }>(
        "/api/jobs/test",
        { method: "POST" }
      );
      setNotice({
        tone: "info",
        text: `Test job #${result.jobId} queued. ${result.message}`
      });
      await loadOverview();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "Could not queue the test job."
      });
    } finally {
      setQueuing(false);
    }
  }

  async function handleLogout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      // The local session view is cleared even if the server call fails.
    }
    router.replace("/login/");
  }

  if (loading) {
    return (
      <div className="splash-screen">
        <BrandMark size={46} />
        <p>Loading your control room...</p>
      </div>
    );
  }

  if (!user || (!data && error)) {
    return (
      <main className="error-screen">
        <div className="error-card">
          <BrandMark size={44} />
          <h1>Dashboard could not load</h1>
          <p>{error || "The server did not return dashboard data."}</p>
          <div className="error-actions">
            <button className="button button-primary" type="button" onClick={handleRefresh}>
              Try again
            </button>
            <button className="button button-ghost" type="button" onClick={handleLogout}>
              Sign out
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (!data) {
    return null;
  }

  const site = data.site;
  const integration = data.integration;
  const connected = Boolean(integration && integration.status === "connected");
  const connectHref = site
    ? `${API_BASE}/api/integrations/blogger/connect?siteId=${site.id}`
    : "#";
  const redirectUri = `${origin}/api/integrations/blogger/callback`;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <BrandMark />
          <div>
            <strong>Traffic Booster</strong>
            <span>Control room</span>
          </div>
        </div>

        <nav className="side-nav" aria-label="Dashboard sections">
          <a className="side-link side-link-active" href="#overview">
            Overview
          </a>
          <a className="side-link" href="#blogger">
            Blogger connection
          </a>
          <a className="side-link" href="#queue">
            Job queue
          </a>
          <a className="side-link" href="#guardrails">
            Safety limits
          </a>
        </nav>

        <div className="sidebar-foot">
          <div className="phase-box">
            <span>Current phase</span>
            <strong>Phase 1 &middot; Foundation</strong>
            <p>Blogger connection and safe automation groundwork.</p>
          </div>

          <div className="user-chip">
            <span className="avatar" aria-hidden="true">
              {user.email.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <strong>{user.email}</strong>
              <span>Administrator</span>
            </div>
          </div>

          <button className="side-signout" type="button" onClick={handleLogout}>
            Sign out
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar" id="overview">
          <div>
            <p className="eyebrow eyebrow-dark">Overview</p>
            <h1>{site ? site.name : "Set up your website"}</h1>
            <p className="topbar-sub">
              {site
                ? site.websiteUrl
                : "Register your Blogger website to begin the connection."}
            </p>
          </div>
          <div className="topbar-actions">
            <span className="live-chip">
              <span className="live-dot" aria-hidden="true" />
              Server online
            </span>
            <button
              className="button button-ghost"
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
            >
              {refreshing ? "Refreshing..." : "Refresh"}
            </button>
          </div>
        </header>

        {notice ? (
          <div className={`alert alert-${notice.tone}`} role="status">
            <span>{notice.text}</span>
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setNotice(null)}
            >
              &times;
            </button>
          </div>
        ) : null}

        {error ? (
          <div className="alert alert-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setError("")}
            >
              &times;
            </button>
          </div>
        ) : null}

        <section className="stat-grid" aria-label="Key numbers">
          <article className="stat-card">
            <span className="stat-label">Content library</span>
            <strong className="stat-value">{data.stats.articles}</strong>
            <span className="stat-foot">No AI content generated in Phase 1</span>
          </article>
          <article className="stat-card">
            <span className="stat-label">Pending jobs</span>
            <strong className="stat-value">{data.stats.pendingJobs}</strong>
            <span className="stat-foot">
              {data.stats.runningJobs > 0
                ? `${data.stats.runningJobs} running now`
                : "Waiting for the cron worker"}
            </span>
          </article>
          <article className="stat-card stat-card-good">
            <span className="stat-label">Completed runs</span>
            <strong className="stat-value">{data.stats.completedJobs}</strong>
            <span className="stat-foot">Safe test jobs processed</span>
          </article>
          <article
            className={`stat-card ${data.stats.failedJobs > 0 ? "stat-card-bad" : ""}`}
          >
            <span className="stat-label">Failed runs</span>
            <strong className="stat-value">{data.stats.failedJobs}</strong>
            <span className="stat-foot">Retries stop at three attempts</span>
          </article>
        </section>

        <div className="content-grid">
          <section className="panel" id="blogger">
            <div className="panel-head">
              <div>
                <p className="eyebrow eyebrow-dark">Publishing destination</p>
                <h2>Blogger connection</h2>
              </div>
              <span
                className={`status-chip ${
                  connected ? "status-chip-live" : "status-chip-idle"
                }`}
              >
                <span className={connected ? "live-dot" : "idle-dot"} aria-hidden="true" />
                {connected ? "Connected" : "Not connected"}
              </span>
            </div>

            {!site ? (
              <div className="setup-block">
                <p className="panel-copy">
                  Start with the public website the engine will serve. This does
                  not change anything on your blog.
                </p>
                <form className="site-form" onSubmit={handleRegisterSite}>
                  <label className="field">
                    <span>Website name</span>
                    <input
                      type="text"
                      value={siteName}
                      onChange={(event) => setSiteName(event.target.value)}
                      maxLength={120}
                      required
                      disabled={savingSite}
                    />
                  </label>
                  <label className="field">
                    <span>Website URL</span>
                    <input
                      type="url"
                      value={siteUrl}
                      onChange={(event) => setSiteUrl(event.target.value)}
                      maxLength={500}
                      placeholder="https://yourblog.blogspot.com/"
                      required
                      disabled={savingSite}
                    />
                  </label>
                  <button
                    className="button button-primary"
                    type="submit"
                    disabled={savingSite}
                  >
                    {savingSite ? "Registering..." : "Register website"}
                  </button>
                </form>
              </div>
            ) : (
              <>
                <div className="site-summary">
                  <span className="site-avatar" aria-hidden="true">
                    {site.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="site-summary-main">
                    <strong>{site.name}</strong>
                    <a
                      href={site.websiteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {site.websiteUrl}
                    </a>
                  </div>
                  <div className="tag-row">
                    <span className="tag">{site.platform}</span>
                    {site.adNetwork ? <span className="tag">{site.adNetwork}</span> : null}
                    <span className="tag">{site.timezone}</span>
                  </div>
                </div>

                {connected && integration ? (
                  <div className="connection-box connection-box-good">
                    <div className="connection-top">
                      <div>
                        <span className="connection-kicker">Read-only check passed</span>
                        <h3>Google account linked to this blog</h3>
                      </div>
                      <span className="check-seal" aria-hidden="true">
                        &#10003;
                      </span>
                    </div>
                    <dl className="detail-list">
                      <div>
                        <dt>Blogger blog ID</dt>
                        <dd>{integration.externalId || site.externalBlogId || "Not available"}</dd>
                      </div>
                      <div>
                        <dt>Last verified</dt>
                        <dd>{formatDate(integration.lastConnectedAt)}</dd>
                      </div>
                      <div>
                        <dt>Access</dt>
                        <dd>Read-only in Phase 1</dd>
                      </div>
                    </dl>
                    {integration.lastError ? (
                      <p className="mini-warning">{integration.lastError}</p>
                    ) : null}
                    <div className="button-row">
                      <button
                        className="button button-primary"
                        type="button"
                        onClick={handleTestBlogger}
                        disabled={testing}
                      >
                        {testing ? "Testing connection..." : "Test connection"}
                      </button>
                      <a className="button button-ghost" href={connectHref}>
                        Reconnect Blogger
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="connection-box">
                    <div className="connection-top">
                      <div>
                        <span className="connection-kicker">Next step</span>
                        <h3>Connect the Google account that owns this blog</h3>
                      </div>
                      <span className="check-seal check-seal-muted" aria-hidden="true">
                        &rarr;
                      </span>
                    </div>
                    <p className="panel-copy">
                      Google will ask for Blogger access. Traffic Booster reads
                      your blog list, finds the matching blog and stores the
                      token encrypted. It does not create, edit or publish posts.
                    </p>

                    {data.googleOAuthConfigured ? (
                      <a className="button button-primary" href={connectHref}>
                        Connect Blogger <span aria-hidden="true">&rarr;</span>
                      </a>
                    ) : (
                      <div className="setup-callout">
                        <strong>Google OAuth is not configured yet</strong>
                        <p>
                          Add <code>GOOGLE_CLIENT_ID</code>,{" "}
                          <code>GOOGLE_CLIENT_SECRET</code> and{" "}
                          <code>GOOGLE_REDIRECT_URI</code> to the server{" "}
                          <code>.env</code>, then restart the app.
                        </p>
                        <p>
                          Authorized redirect URI:
                          <code>{redirectUri || "https://YOUR-APP-DOMAIN/api/integrations/blogger/callback"}</code>
                        </p>
                      </div>
                    )}
                  </div>
                )}

                <p className="panel-note">
                  Your existing Blogger posts and theme stay untouched. Blogger
                  publishing is added in a later phase, behind quality checks.
                </p>
              </>
            )}
          </section>

          <section className="panel" id="guardrails">
            <div className="panel-head">
              <div>
                <p className="eyebrow eyebrow-dark">Engine guardrails</p>
                <h2>Safe by default</h2>
              </div>
              <span className="status-chip status-chip-lock">
                <span className="lock-dot" aria-hidden="true" />
                Locked
              </span>
            </div>

            <ul className="guardrail-list">
              <li>
                <div>
                  <strong>Automatic publishing</strong>
                  <span>Drafts and publishing are not active in Phase 1.</span>
                </div>
                <span className="value-chip value-chip-off">Off</span>
              </li>
              <li>
                <div>
                  <strong>Paid traffic</strong>
                  <span>Organic search and referrals only. No bought visits.</span>
                </div>
                <span className="value-chip value-chip-off">Disabled</span>
              </li>
              <li>
                <div>
                  <strong>Target markets</strong>
                  <span>Where the content and promotion strategy will focus.</span>
                </div>
                <span className="value-chip">US &middot; UK &middot; CA &middot; AU</span>
              </li>
              <li>
                <div>
                  <strong>Daily AI budget</strong>
                  <span>
                    Configured limit: ${data.settings.dailyAiBudgetUsd.toFixed(2)}.
                    No AI provider is called yet.
                  </span>
                </div>
                <span className="value-chip value-chip-off">Idle</span>
              </li>
              <li>
                <div>
                  <strong>AI agents</strong>
                  <span>Research, writing and distribution arrive in later phases.</span>
                </div>
                <span className="value-chip value-chip-off">Not active</span>
              </li>
            </ul>

            <div className="guardrail-note">
              <strong>Phase 1 goal</strong>
              <p>
                A secure dashboard, a working database, a cron worker and a
                verified Blogger link. Nothing is published automatically.
              </p>
            </div>
          </section>
        </div>

        <section className="panel queue-panel" id="queue">
          <div className="panel-head">
            <div>
              <p className="eyebrow eyebrow-dark">Background automation</p>
              <h2>Job queue</h2>
            </div>
            <div className="button-row">
              <button
                className="button button-ghost"
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
              >
                {refreshing ? "Refreshing..." : "Refresh list"}
              </button>
              <button
                className="button button-primary"
                type="button"
                onClick={handleQueueTest}
                disabled={queuing}
              >
                {queuing ? "Queuing..." : "Queue test job"}
              </button>
            </div>
          </div>

          <p className="panel-copy">
            &ldquo;Queue test job&rdquo; adds a safe <code>system.noop</code> job.
            It writes one log row and changes no website content. The cPanel cron
            worker processes it within five minutes.
          </p>

          <div className="table-wrap">
            <table className="job-table">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Attempts</th>
                  <th>Scheduled</th>
                  <th>Finished</th>
                </tr>
              </thead>
              <tbody>
                {data.recentJobs.length === 0 ? (
                  <tr>
                    <td className="empty-cell" colSpan={6}>
                      No automation jobs yet. Queue a test job, then let the cron
                      worker run.
                    </td>
                  </tr>
                ) : (
                  data.recentJobs.map((job) => (
                    <tr key={job.id}>
                      <td className="mono-cell">#{job.id}</td>
                      <td>
                        <code>{job.jobType}</code>
                      </td>
                      <td>
                        <span className={`job-status job-status-${job.status}`}>
                          {formatJobStatus(job.status)}
                        </span>
                        {job.errorMessage ? (
                          <span className="job-error" title={job.errorMessage}>
                            {job.errorMessage}
                          </span>
                        ) : null}
                      </td>
                      <td>
                        {job.attempts} / {job.maxAttempts}
                      </td>
                      <td>{formatDate(job.scheduledAt)}</td>
                      <td>
                        {job.completedAt
                          ? formatDate(job.completedAt)
                          : job.startedAt
                            ? "Running"
                            : "Waiting"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <footer className="main-foot">
          <span>
            {data.application.name} v{data.application.version} &middot; Phase{" "}
            {data.application.phase}
          </span>
          <span>Organic acquisition only. No guaranteed rankings, traffic or CPM.</span>
        </footer>
      </main>
    </div>
  );
}
