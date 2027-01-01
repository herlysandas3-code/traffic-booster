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
  AiDraft,
  AnalyticsReport,
  ContentReport,
  CountryRow,
  Overview,
  ResearchReport,
  SiteTestResult,
  SocialReport,
  User
} from "@/lib/types";

type Notice = {
  tone: "success" | "error" | "info";
  text: string;
};

const OAUTH_ERRORS: Record<string, string> = {
  access_denied: "Google access was denied. Nothing was connected.",
  denied: "Google access was denied. Nothing was connected.",
  google_error: "Google did not complete the authorization. Please try again.",
  not_configured: "Google OAuth is not configured on the server yet.",
  session: "Your admin session ended before the callback arrived. Sign in and try again.",
  state: "The connection request expired or was already used. Start the connection again.",
  site_missing: "The registered website could not be found. Register it and try again.",
  no_refresh_token:
    "Google did not return a long-lived token. Remove Traffic Booster access from your Google account, then connect again.",
  oauth_failed: "The account could not be connected. Check the server log and try again."
};

function oauthErrorMessage(
  reason: string,
  label: string,
  extra?: Record<string, string>
): string {
  if (reason === "no_matching_property") {
    if (label === "Google Analytics 4") {
      return "No Google Analytics 4 property under this Google account matched the registered website. Check that the GA4 tag is installed on the site, then connect again.";
    }
    return "No Search Console property under this Google account matched the registered website. Add the site to Search Console, then connect again.";
  }
  if (reason === "no_matching_blog") {
    return "No Blogger blog under this Google account matched the registered website URL. Check the URL and the Google account you choose.";
  }
  return (extra && extra[reason]) || OAUTH_ERRORS[reason] || OAUTH_ERRORS.oauth_failed;
}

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

function formatNumber(value: number | undefined): string {
  return new Intl.NumberFormat("en-US").format(Number(value) || 0);
}

function formatPercent(value: number | undefined): string {
  return `${((Number(value) || 0) * 100).toFixed(2)}%`;
}

function formatPosition(value: number | undefined): string {
  const number = Number(value) || 0;
  return number > 0 ? number.toFixed(1) : "—";
}

type MergedCountry = {
  code: string;
  name: string;
  target: boolean;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  sessions: number;
  users: number;
};

function mergeCountries(report: AnalyticsReport): MergedCountry[] {
  const merged = new Map<string, MergedCountry>();

  for (const row of report.searchConsole.countries) {
    merged.set(row.code, {
      code: row.code,
      name: row.name,
      target: row.target,
      clicks: Number(row.clicks) || 0,
      impressions: Number(row.impressions) || 0,
      ctr: Number(row.ctr) || 0,
      position: Number(row.position) || 0,
      sessions: 0,
      users: 0
    });
  }

  for (const row of report.ga4.countries) {
    const existing: MergedCountry = merged.get(row.code) || {
      code: row.code,
      name: row.name,
      target: row.target,
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 0,
      sessions: 0,
      users: 0
    };
    existing.sessions = Number(row.sessions) || 0;
    existing.users = Number(row.users) || 0;
    merged.set(row.code, existing);
  }

  return [...merged.values()]
    .sort((a, b) => {
      if (a.target !== b.target) {
        return a.target ? -1 : 1;
      }
      return b.clicks + b.sessions - (a.clicks + a.sessions);
    })
    .slice(0, 12);
}

function targetBadge(row: CountryRow): boolean {
  return row.target;
}

const OPPORTUNITY_TYPE_LABELS: Record<string, string> = {
  striking_distance: "Striking distance",
  low_ctr: "Low CTR",
  content_gap: "Content gap",
  market_gap: "Market gap"
};

function opportunityTypeLabel(type: string): string {
  return OPPORTUNITY_TYPE_LABELS[type] || type;
}

function formatScore(value: number | undefined): string {
  return (Number(value) || 0).toFixed(1);
}

function opportunityStatusClass(status: string): string {
  if (status === "planned") {
    return "job-status-running";
  }
  if (status === "ignored") {
    return "job-status-failed";
  }
  if (status === "done") {
    return "job-status-completed";
  }
  return "job-status-pending";
}

function draftStatusClass(status: string): string {
  if (status === "approved" || status === "published") {
    return "job-status-completed";
  }
  if (status === "rejected") {
    return "job-status-failed";
  }
  return "job-status-pending";
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [report, setReport] = useState<AnalyticsReport | null>(null);
  const [reportDays, setReportDays] = useState(28);
  const [research, setResearch] = useState<ResearchReport | null>(null);
  const [researchType, setResearchType] = useState("all");
  const [researchCountry, setResearchCountry] = useState("all");
  const [researchStatus, setResearchStatus] = useState("active");
  const [content, setContent] = useState<ContentReport | null>(null);
  const [social, setSocial] = useState<SocialReport | null>(null);
  const [openDraft, setOpenDraft] = useState<AiDraft | null>(null);
  const [competitorDomain, setCompetitorDomain] = useState("");
  const [competitorLabel, setCompetitorLabel] = useState("");
  const [addingCompetitor, setAddingCompetitor] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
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

  const loadReport = useCallback(async (days: number) => {
    const result = await api<AnalyticsReport>(
      `/api/analytics/report?days=${days}`
    );
    setReport(result);
  }, []);

  const loadContent = useCallback(async () => {
    const result = await api<ContentReport>("/api/content/drafts");
    setContent(result);
  }, []);

  const loadSocial = useCallback(async () => {
    const result = await api<SocialReport>("/api/social/report");
    setSocial(result);
  }, []);

  const loadResearch = useCallback(
    async (filters?: { type?: string; country?: string; status?: string }) => {
      const type = filters?.type ?? researchType;
      const country = filters?.country ?? researchCountry;
      const status = filters?.status ?? researchStatus;
      const params = new URLSearchParams();
      if (type && type !== "all") {
        params.set("type", type);
      }
      if (country && country !== "all") {
        params.set("country", country);
      }
      params.set("status", status || "active");
      const result = await api<ResearchReport>(
        `/api/research/report?${params.toString()}`
      );
      setResearch(result);
    },
    [researchType, researchCountry, researchStatus]
  );

  useEffect(() => {
    setOrigin(window.location.origin);

    const params = new URLSearchParams(window.location.search);
    const bloggerResult = params.get("blogger");
    const scResult = params.get("searchconsole");
    const gaResult = params.get("ga4");
    const reason = params.get("reason") || "oauth_failed";

    if (bloggerResult === "connected") {
      setNotice({
        tone: "success",
        text: "Blogger is connected in read-only mode. No posts were changed."
      });
    } else if (bloggerResult === "error") {
      setNotice({
        tone: "error",
        text: oauthErrorMessage(reason, "Blogger", {
          no_matching_blog:
            "No Blogger blog under this Google account matched the registered website URL. Check the URL and the Google account you choose."
        })
      });
    }

    if (scResult === "connected") {
      setNotice({
        tone: "success",
        text: "Search Console is connected. The first sync is queued and runs when the cron worker starts (up to five minutes)."
      });
    } else if (scResult === "error") {
      setNotice({
        tone: "error",
        text: oauthErrorMessage(reason, "Search Console")
      });
    }

    if (gaResult === "connected") {
      setNotice({
        tone: "success",
        text: "Google Analytics 4 is connected. The first sync is queued and runs when the cron worker starts (up to five minutes)."
      });
    } else if (gaResult === "error") {
      setNotice({
        tone: "error",
        text: oauthErrorMessage(reason, "Google Analytics 4")
      });
    }

    if (bloggerResult || scResult || gaResult) {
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
        const [overview, analytics, researchReport, contentReport, socialReport] =
          await Promise.all([
            api<Overview>("/api/overview"),
            api<AnalyticsReport>("/api/analytics/report?days=28"),
            api<ResearchReport>("/api/research/report?status=active"),
            api<ContentReport>("/api/content/drafts"),
            api<SocialReport>("/api/social/report")
          ]);
        if (active) {
          setData(overview);
          setReport(analytics);
          setResearch(researchReport);
          setContent(contentReport);
          setSocial(socialReport);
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
      await loadReport(reportDays);
      await loadResearch();
      await loadContent();
      await loadSocial();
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

  async function handleDaysChange(days: number) {
    setReportDays(days);
    try {
      await loadReport(days);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Could not load analytics for this period."
      );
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
      await loadReport(reportDays);
      setNotice({
        tone: "success",
        text: "Website registered. You can connect Blogger, Search Console and GA4 now."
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

  async function handleTestProvider(key: string, path: string) {
    setBusy(key);
    setNotice(null);
    try {
      const result = await api<{ message: string }>(path, { method: "POST" });
      setNotice({ tone: "success", text: result.message });
      await loadOverview();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The connection test failed."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleQueueAction(
    key: string,
    path: string,
    body?: Record<string, unknown>
  ) {
    setBusy(key);
    setNotice(null);
    try {
      const result = await api<{ message?: string; jobId?: number }>(path, {
        method: "POST",
        body: body ? JSON.stringify(body) : undefined
      });
      setNotice({ tone: "info", text: result.message || "Request queued." });
      await loadOverview();
      await loadReport(reportDays);
      await loadResearch();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The request could not be queued."
      });
    } finally {
      setBusy(null);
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

  async function handleResearchFilter(next: {
    type?: string;
    country?: string;
    status?: string;
  }) {
    if (next.type !== undefined) {
      setResearchType(next.type);
    }
    if (next.country !== undefined) {
      setResearchCountry(next.country);
    }
    if (next.status !== undefined) {
      setResearchStatus(next.status);
    }
    try {
      await loadResearch(next);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Could not load keyword research for these filters."
      );
    }
  }

  async function handleAnalyzeOpportunities() {
    setBusy("analyze");
    setNotice(null);
    try {
      const result = await api<{ message?: string }>("/api/research/analyze", {
        method: "POST"
      });
      setNotice({
        tone: "info",
        text: result.message || "Keyword research analysis queued."
      });
      await loadOverview();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The keyword research analysis could not be queued."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleAddCompetitor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (addingCompetitor) {
      return;
    }
    setAddingCompetitor(true);
    setNotice(null);
    try {
      const result = await api<{ message?: string }>("/api/research/competitors", {
        method: "POST",
        body: JSON.stringify({
          domain: competitorDomain.trim(),
          label: competitorLabel.trim()
        })
      });
      setCompetitorDomain("");
      setCompetitorLabel("");
      setNotice({
        tone: "info",
        text: result.message || "Competitor added."
      });
      await loadOverview();
      await loadResearch();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The competitor could not be added."
      });
    } finally {
      setAddingCompetitor(false);
    }
  }

  async function handleFetchCompetitor(competitorId: number) {
    setBusy(`competitor-${competitorId}`);
    setNotice(null);
    try {
      const result = await api<{ message?: string }>(
        `/api/research/competitors/${competitorId}/fetch`,
        { method: "POST" }
      );
      setNotice({
        tone: "info",
        text: result.message || "Competitor fetch queued."
      });
      await loadOverview();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The competitor fetch could not be queued."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleRemoveCompetitor(competitorId: number) {
    setBusy(`competitor-${competitorId}`);
    setNotice(null);
    try {
      const result = await api<{ message?: string }>(
        `/api/research/competitors/${competitorId}`,
        { method: "DELETE" }
      );
      setNotice({
        tone: "info",
        text: result.message || "Competitor removed."
      });
      await loadResearch();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The competitor could not be removed."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleOpportunityStatus(opportunityId: number, status: string) {
    setBusy(`opportunity-${opportunityId}`);
    setNotice(null);
    try {
      const result = await api<{ message?: string }>(
        `/api/research/opportunities/${opportunityId}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status })
        }
      );
      setNotice({
        tone: "info",
        text: result.message || "Opportunity updated."
      });
      await loadResearch();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The opportunity could not be updated."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleGenerateDraft(opportunityId: number) {
    setBusy(`draft-${opportunityId}`);
    setNotice(null);
    try {
      const result = await api<{ message?: string }>("/api/content/generate", {
        method: "POST",
        body: JSON.stringify({ opportunityId })
      });
      setNotice({
        tone: "info",
        text: result.message || "AI draft queued."
      });
      await loadContent();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The AI draft could not be queued."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleOpenDraft(draftId: number) {
    setBusy(`open-${draftId}`);
    setNotice(null);
    try {
      const result = await api<{ draft: AiDraft }>(
        `/api/content/drafts/${draftId}`
      );
      setOpenDraft(result.draft);
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The draft could not be loaded."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleDraftStatus(draftId: number, status: string) {
    setBusy(`draftrow-${draftId}`);
    setNotice(null);
    try {
      const result = await api<{ message?: string }>(
        `/api/content/drafts/${draftId}`,
        {
          method: "PATCH",
          body: JSON.stringify(
            status === "approved"
              ? { status, rightsVerified: true }
              : { status }
          )
        }
      );
      setNotice({
        tone: "info",
        text: result.message || "Draft updated."
      });
      await loadContent();
      if (openDraft && openDraft.id === draftId) {
        const refreshed = await api<{ draft: AiDraft }>(
          `/api/content/drafts/${draftId}`
        );
        setOpenDraft(refreshed.draft);
      }
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The draft could not be updated."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteDraft(draftId: number) {
    setBusy(`draftrow-${draftId}`);
    setNotice(null);
    try {
      const result = await api<{ message?: string }>(
        `/api/content/drafts/${draftId}`,
        { method: "DELETE" }
      );
      setNotice({
        tone: "info",
        text: result.message || "Draft deleted."
      });
      if (openDraft && openDraft.id === draftId) {
        setOpenDraft(null);
      }
      await loadContent();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The draft could not be deleted."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handlePublishDraft(draft: AiDraft) {
    const publishing = content ? content.publishing : null;
    if (!publishing || !publishing.enabled) {
      setNotice({
        tone: "error",
        text: "Publishing is disabled. Set PUBLISHING_ENABLED=true in the server .env file, then restart the app."
      });
      return;
    }
    if (!draft.bloggerPostId && publishing.bloggerConnected === false) {
      setNotice({
        tone: "error",
        text: "Connect Blogger in read-only mode first. Publishing needs the connected blog."
      });
      return;
    }

    let overrideChecks = false;
    let overrideReason = "";
    const minReason = publishing.minOverrideReasonLength || 10;
    if (!draft.checks.passed) {
      const failed = draft.checks.total - draft.checks.passedCount;
      const reason = window.prompt(
        `This draft failed ${failed} of ${draft.checks.total} editorial checks. Type a short reason (${minReason}+ characters) to publish anyway, or Cancel.`
      );
      if (reason === null) {
        return;
      }
      overrideReason = reason.trim();
      if (overrideReason.length < minReason) {
        setNotice({
          tone: "error",
          text: `Write a short reason (at least ${minReason} characters) to override the failed checks.`
        });
        return;
      }
      overrideChecks = true;
    } else {
      const ok = window.confirm(
        `Publish "${draft.title}" to Blogger now? It becomes live on your blog.`
      );
      if (!ok) {
        return;
      }
    }

    setBusy(`publish-${draft.id}`);
    setNotice(null);
    try {
      const result = await api<{ message?: string }>(
        `/api/content/drafts/${draft.id}/publish`,
        {
          method: "POST",
          body: JSON.stringify({ overrideChecks, overrideReason })
        }
      );
      setNotice({
        tone: "info",
        text: result.message || "Publish queued."
      });
      await loadContent();
      if (openDraft && openDraft.id === draft.id) {
        const refreshed = await api<{ draft: AiDraft }>(
          `/api/content/drafts/${draft.id}`
        );
        setOpenDraft(refreshed.draft);
      }
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The publish request could not be queued."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleTestSocialChannel(channelKey: string) {
    setBusy(`social-test-${channelKey}`);
    setNotice(null);
    try {
      const result = await api<{ message: string; account?: string }>(
        `/api/social/channels/${channelKey}/test`,
        { method: "POST" }
      );
      setNotice({
        tone: "success",
        text: result.message || "Social channel connection is valid."
      });
      await loadSocial();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The social channel test failed."
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleSharePost(postId: number, channelKey: string) {
    const channel = social?.channels.find((item) => item.key === channelKey);
    if (!social || !social.settings.enabled) {
      setNotice({
        tone: "error",
        text: "Social sharing is disabled. Set SOCIAL_SHARE_ENABLED=true in the server .env file, then restart the app."
      });
      return;
    }
    if (!channel || !channel.configured) {
      setNotice({
        tone: "error",
        text: "This channel is not configured on the server yet."
      });
      return;
    }
    const ok = window.confirm(
      `Share this post on ${channel.label} now? The cron worker sends one message with the post title and link.`
    );
    if (!ok) {
      return;
    }
    setBusy(`social-share-${postId}-${channelKey}`);
    setNotice(null);
    try {
      const result = await api<{ message?: string }>("/api/social/shares", {
        method: "POST",
        body: JSON.stringify({ postId, channel: channelKey })
      });
      setNotice({
        tone: "info",
        text: result.message || "Share queued."
      });
      await loadSocial();
      await loadOverview();
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof ApiError
            ? caught.message
            : "The share could not be queued."
      });
    } finally {
      setBusy(null);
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

  const scIntegration = data.integrations.search_console;
  const gaIntegration = data.integrations.ga4;
  const scConnected = Boolean(scIntegration && scIntegration.status === "connected");
  const gaConnected = Boolean(gaIntegration && gaIntegration.status === "connected");
  const scConnectHref = site
    ? `${API_BASE}/api/integrations/search-console/connect?siteId=${site.id}`
    : "#";
  const gaConnectHref = site
    ? `${API_BASE}/api/integrations/ga4/connect?siteId=${site.id}`
    : "#";

  const countryRows = report ? mergeCountries(report) : [];
  const hasAnyCountryData = countryRows.length > 0;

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
          <a className="side-link" href="#analytics">
            Search &amp; analytics
          </a>
          <a className="side-link" href="#research">
            Keyword opportunities
          </a>
          <a className="side-link" href="#topics">
            Topics &amp; markets
          </a>
          <a className="side-link" href="#competitors">
            Competitors
          </a>
          <a className="side-link" href="#drafts">
            AI drafts
          </a>
          <a className="side-link" href="#google">
            Google integrations
          </a>
          <a className="side-link" href="#content">
            Existing content
          </a>
          <a className="side-link" href="#blogger">
            Blogger connection
          </a>
          <a className="side-link" href="#social">
            Social distribution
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
            <strong>Phase 6 &middot; Manual social distribution</strong>
            <p>
              Live posts reach a social channel only after you click Share.
              Nothing is posted or published automatically.
            </p>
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
            <span className="stat-label">Imported posts</span>
            <strong className="stat-value">{data.stats.importedPosts}</strong>
            <span className="stat-foot">Read-only Blogger inventory</span>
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
            <span className="stat-foot">Read-only jobs processed</span>
          </article>
          <article
            className={`stat-card ${data.stats.failedJobs > 0 ? "stat-card-bad" : ""}`}
          >
            <span className="stat-label">Failed runs</span>
            <strong className="stat-value">{data.stats.failedJobs}</strong>
            <span className="stat-foot">Retries stop at three attempts</span>
          </article>
        </section>

        <section className="panel analytics-panel" id="analytics">
          <div className="panel-head">
            <div>
              <p className="eyebrow eyebrow-dark">Country-level reporting</p>
              <h2>Search &amp; analytics</h2>
            </div>
            <div className="button-row">
              <label className="range-field">
                <span>Period</span>
                <select
                  value={reportDays}
                  onChange={(event) => handleDaysChange(Number(event.target.value))}
                  disabled={refreshing}
                  aria-label="Reporting period"
                >
                  <option value={7}>Last 7 days</option>
                  <option value={28}>Last 28 days</option>
                  <option value={90}>Last 90 days</option>
                </select>
              </label>
              <button
                className="button button-ghost"
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
              >
                {refreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>

          {!report ? (
            <p className="panel-copy">Analytics data is loading...</p>
          ) : (
            <>
              <p className="panel-copy">
                Read-only data stored from Google Search Console and Google
                Analytics 4
                {report.site
                  ? ` for ${report.range.from} to ${report.range.to}`
                  : ""}
                . Target markets are highlighted first.
              </p>

              <div className="insight-grid">
                <article className="insight-box">
                  <div className="insight-head">
                    <div>
                      <span className="connection-kicker">Google Search Console</span>
                      <h3>
                        {report.searchConsole.connected
                          ? report.searchConsole.property || "Connected"
                          : "Not connected"}
                      </h3>
                    </div>
                    <span
                      className={`status-chip ${
                        report.searchConsole.connected
                          ? "status-chip-live"
                          : "status-chip-idle"
                      }`}
                    >
                      <span
                        className={
                          report.searchConsole.connected ? "live-dot" : "idle-dot"
                        }
                        aria-hidden="true"
                      />
                      {report.searchConsole.connected ? "Connected" : "Off"}
                    </span>
                  </div>

                  {report.searchConsole.connected ? (
                    <>
                      <div className="insight-metrics">
                        <div>
                          <span>Clicks</span>
                          <strong>{formatNumber(report.searchConsole.summary.clicks)}</strong>
                        </div>
                        <div>
                          <span>Impressions</span>
                          <strong>{formatNumber(report.searchConsole.summary.impressions)}</strong>
                        </div>
                        <div>
                          <span>CTR</span>
                          <strong>{formatPercent(report.searchConsole.summary.ctr)}</strong>
                        </div>
                        <div>
                          <span>Avg position</span>
                          <strong>{formatPosition(report.searchConsole.summary.position)}</strong>
                        </div>
                      </div>
                      {!report.searchConsole.hasData ? (
                        <p className="mini-note">
                          No Search Console rows stored for this period yet. Run
                          a sync from Google integrations, or check that the
                          site is verified in Search Console.
                        </p>
                      ) : null}
                      <p className="panel-note">
                        Last synced: {formatDate(report.searchConsole.lastSyncedAt)}
                      </p>
                    </>
                  ) : (
                    <p className="panel-copy">
                      Connect Search Console in the Google integrations section
                      to import clicks, impressions and average positions.
                    </p>
                  )}
                </article>

                <article className="insight-box">
                  <div className="insight-head">
                    <div>
                      <span className="connection-kicker">Google Analytics 4</span>
                      <h3>
                        {report.ga4.connected
                          ? report.ga4.propertyName || report.ga4.property || "Connected"
                          : "Not connected"}
                      </h3>
                    </div>
                    <span
                      className={`status-chip ${
                        report.ga4.connected
                          ? "status-chip-live"
                          : "status-chip-idle"
                      }`}
                    >
                      <span
                        className={report.ga4.connected ? "live-dot" : "idle-dot"}
                        aria-hidden="true"
                      />
                      {report.ga4.connected ? "Connected" : "Off"}
                    </span>
                  </div>

                  {report.ga4.connected ? (
                    <>
                      <div className="insight-metrics">
                        <div>
                          <span>Sessions</span>
                          <strong>{formatNumber(report.ga4.summary.sessions)}</strong>
                        </div>
                        <div>
                          <span>Users</span>
                          <strong>{formatNumber(report.ga4.summary.users)}</strong>
                        </div>
                        <div>
                          <span>Pageviews</span>
                          <strong>{formatNumber(report.ga4.summary.pageviews)}</strong>
                        </div>
                        <div>
                          <span>Engaged sessions</span>
                          <strong>{formatNumber(report.ga4.summary.engagedSessions)}</strong>
                        </div>
                      </div>
                      {!report.ga4.hasData ? (
                        <p className="mini-note">
                          No Google Analytics 4 rows stored for this period yet.
                          Run a sync from Google integrations, or check that the
                          GA4 tag sends data.
                        </p>
                      ) : null}
                      <p className="panel-note">Last synced: {formatDate(report.ga4.lastSyncedAt)}</p>
                    </>
                  ) : (
                    <p className="panel-copy">
                      Connect Google Analytics 4 in the Google integrations
                      section to import sessions, users and pageviews.
                    </p>
                  )}
                </article>
              </div>

              <div className="table-wrap analytics-table">
                <table className="job-table">
                  <thead>
                    <tr>
                      <th>Country</th>
                      <th>Clicks</th>
                      <th>Impressions</th>
                      <th>CTR</th>
                      <th>Position</th>
                      <th>Sessions</th>
                      <th>Users</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!hasAnyCountryData ? (
                      <tr>
                        <td className="empty-cell" colSpan={7}>
                          No country data yet. Connect Search Console or GA4, run
                          a sync and refresh after the cron worker runs.
                        </td>
                      </tr>
                    ) : (
                      countryRows.map((row) => (
                        <tr key={row.code}>
                          <td>
                            <span className="country-cell">
                              <strong>{row.name}</strong>
                              {targetBadge(row) ? (
                                <span className="tag target-tag">Target</span>
                              ) : null}
                            </span>
                          </td>
                          <td>{formatNumber(row.clicks)}</td>
                          <td>{formatNumber(row.impressions)}</td>
                          <td>{row.impressions > 0 ? formatPercent(row.ctr) : "—"}</td>
                          <td>{formatPosition(row.position)}</td>
                          <td>{formatNumber(row.sessions)}</td>
                          <td>{formatNumber(row.users)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <p className="panel-note">
                Data is read-only and comes from daily sync jobs. A new sync runs
                automatically each day, or click <strong>Sync now</strong> below.
              </p>
            </>
          )}
        </section>

        <section className="panel research-panel" id="research">
          <div className="panel-head">
            <div>
              <p className="eyebrow eyebrow-dark">
                Keyword research &amp; opportunity scoring
              </p>
              <h2>Keyword opportunities</h2>
            </div>
            <div className="button-row">
              <button
                className="button button-primary"
                type="button"
                onClick={handleAnalyzeOpportunities}
                disabled={!research?.connected || busy === "analyze"}
              >
                {busy === "analyze" ? "Queuing..." : "Run analysis"}
              </button>
            </div>
          </div>

          <p className="panel-copy">
            Every opportunity comes from real Search Console queries (last 28
            days), matched against your imported post inventory and public
            competitor post lists. Scores are simple, visible rules. They are
            not Google data and they do not promise rankings.
          </p>

          {!research ? (
            <p className="panel-copy">Research data is loading...</p>
          ) : (
            <>
              <dl className="detail-list content-summary">
                <div>
                  <dt>Keywords indexed</dt>
                  <dd>{formatNumber(research.keywordsIndexed)}</dd>
                </div>
                <div>
                  <dt>Opportunities</dt>
                  <dd>{formatNumber(research.summary.opportunities)}</dd>
                </div>
                <div>
                  <dt>Planned</dt>
                  <dd>{formatNumber(research.summary.planned)}</dd>
                </div>
                <div>
                  <dt>Last analysis</dt>
                  <dd>{formatDate(research.lastAnalysisAt)}</dd>
                </div>
              </dl>

              {!research.connected ? (
                <div className="setup-callout">
                  <strong>Connect Search Console to start keyword research</strong>
                  <p>
                    Query data comes from Search Console. Connect it in Google
                    integrations, click Sync now, wait for the cron worker,
                    then run the analysis.
                  </p>
                </div>
              ) : research.keywordsIndexed === 0 ? (
                <p className="mini-note">
                  No query rows stored yet. Click Sync now on the Search Console
                  card, wait for the cron worker, then click Run analysis.
                </p>
              ) : null}

              <div className="filter-row">
                <label className="range-field">
                  <span>Type</span>
                  <select
                    value={researchType}
                    onChange={(event) =>
                      handleResearchFilter({ type: event.target.value })
                    }
                    aria-label="Opportunity type"
                  >
                    <option value="all">All types</option>
                    <option value="striking_distance">Striking distance</option>
                    <option value="low_ctr">Low CTR</option>
                    <option value="content_gap">Content gap</option>
                    <option value="market_gap">Market gap</option>
                  </select>
                </label>
                <label className="range-field">
                  <span>Country</span>
                  <select
                    value={researchCountry}
                    onChange={(event) =>
                      handleResearchFilter({ country: event.target.value })
                    }
                    aria-label="Country filter"
                  >
                    <option value="all">All countries</option>
                    <option value="US">United States (target)</option>
                    <option value="GB">United Kingdom (target)</option>
                    <option value="CA">Canada (target)</option>
                    <option value="AU">Australia (target)</option>
                    {research.markets
                      .filter((market) => !market.target)
                      .map((market) => (
                        <option key={market.code} value={market.code}>
                          {market.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="range-field">
                  <span>Status</span>
                  <select
                    value={researchStatus}
                    onChange={(event) =>
                      handleResearchFilter({ status: event.target.value })
                    }
                    aria-label="Opportunity status"
                  >
                    <option value="active">Active (new + planned)</option>
                    <option value="new">New</option>
                    <option value="planned">Planned</option>
                    <option value="ignored">Ignored</option>
                    <option value="done">Done</option>
                    <option value="all">All</option>
                  </select>
                </label>
              </div>

              <div className="table-wrap">
                <table className="job-table">
                  <thead>
                    <tr>
                      <th>Keyword</th>
                      <th>Type</th>
                      <th>Country</th>
                      <th>Intent</th>
                      <th>Impressions</th>
                      <th>Clicks</th>
                      <th>CTR</th>
                      <th>Pos.</th>
                      <th>Score</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {research.opportunities.length === 0 ? (
                      <tr>
                        <td className="empty-cell" colSpan={11}>
                          No opportunities match these filters yet. Sync Search
                          Console, click Run analysis, wait for the cron worker,
                          then refresh.
                        </td>
                      </tr>
                    ) : (
                      research.opportunities.map((item) => (
                        <tr key={item.id}>
                          <td>
                            <span className="opportunity-keyword">
                              <strong>{item.keyword}</strong>
                              {item.page ? (
                                <a
                                  className="post-link"
                                  href={item.page}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  {item.page.replace(/^https?:\/\//, "")}
                                </a>
                              ) : null}
                              {item.cluster ? (
                                <span className="tag">{item.cluster}</span>
                              ) : null}
                              {item.reasons.length > 0 ? (
                                <span className="opportunity-reasons">
                                  {item.reasons.join(" · ")}
                                </span>
                              ) : null}
                            </span>
                          </td>
                          <td>
                            <span className="tag">
                              {opportunityTypeLabel(item.type)}
                            </span>
                          </td>
                          <td>
                            <span className="country-cell">
                              <span>{item.countryName}</span>
                              {item.target ? (
                                <span className="tag target-tag">Target</span>
                              ) : null}
                            </span>
                          </td>
                          <td>{item.intent}</td>
                          <td>{formatNumber(item.impressions)}</td>
                          <td>{formatNumber(item.clicks)}</td>
                          <td>{formatPercent(item.ctr)}</td>
                          <td>{formatPosition(item.position)}</td>
                          <td>
                            <strong>{formatScore(item.score)}</strong>
                          </td>
                          <td>
                            <span
                              className={`job-status ${opportunityStatusClass(
                                item.status
                              )}`}
                            >
                              {formatJobStatus(item.status)}
                            </span>
                          </td>
                          <td>
                            <span className="inline-actions">
                              {item.status !== "ignored" ? (
                                <button
                                  className="mini-button"
                                  type="button"
                                  onClick={() => handleGenerateDraft(item.id)}
                                  disabled={busy === `draft-${item.id}`}
                                >
                                  {busy === `draft-${item.id}`
                                    ? "Queuing..."
                                    : "Draft"}
                                </button>
                              ) : null}
                              {item.status !== "planned" ? (
                                <button
                                  className="mini-button"
                                  type="button"
                                  onClick={() =>
                                    handleOpportunityStatus(item.id, "planned")
                                  }
                                  disabled={busy === `opportunity-${item.id}`}
                                >
                                  Plan
                                </button>
                              ) : null}
                              {item.status !== "ignored" ? (
                                <button
                                  className="mini-button"
                                  type="button"
                                  onClick={() =>
                                    handleOpportunityStatus(item.id, "ignored")
                                  }
                                  disabled={busy === `opportunity-${item.id}`}
                                >
                                  Ignore
                                </button>
                              ) : null}
                              {item.status !== "new" ? (
                                <button
                                  className="mini-button"
                                  type="button"
                                  onClick={() =>
                                    handleOpportunityStatus(item.id, "new")
                                  }
                                  disabled={busy === `opportunity-${item.id}`}
                                >
                                  Reset
                                </button>
                              ) : null}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <p className="panel-note">
                Showing up to 25 rows, highest score first. Striking distance:
                ranks 4&ndash;20 with impressions. Low CTR: top-3 ranking with
                CTR well below the expected value. Content gap: impressions
                with no matching post in your inventory. Market gap: weak
                visibility in a target country.
              </p>
            </>
          )}
        </section>

        <section className="panel topics-panel" id="topics">
          <div className="panel-head">
            <div>
              <p className="eyebrow eyebrow-dark">
                Topic discovery &amp; market analysis
              </p>
              <h2>Topic clusters &amp; markets</h2>
            </div>
          </div>

          <p className="panel-copy">
            Clusters group keyword opportunities by your post labels, or by the
            most shared word when no label matches. Markets show clicks,
            impressions and open opportunities by country.
          </p>

          {!research ? (
            <p className="panel-copy">Research data is loading...</p>
          ) : (
            <>
              <h3 className="subhead">Topic clusters</h3>
              <div className="table-wrap">
                <table className="job-table">
                  <thead>
                    <tr>
                      <th>Cluster</th>
                      <th>Keywords</th>
                      <th>Opportunities</th>
                      <th>Impressions</th>
                      <th>Clicks</th>
                      <th>Avg position</th>
                      <th>Top score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {research.clusters.length === 0 ? (
                      <tr>
                        <td className="empty-cell" colSpan={7}>
                          No topic clusters yet. Run the analysis after a Search
                          Console sync.
                        </td>
                      </tr>
                    ) : (
                      research.clusters.map((row) => (
                        <tr key={row.cluster}>
                          <td>
                            <strong>{row.cluster}</strong>
                          </td>
                          <td>{formatNumber(row.keywords)}</td>
                          <td>{formatNumber(row.opportunities)}</td>
                          <td>{formatNumber(row.impressions)}</td>
                          <td>{formatNumber(row.clicks)}</td>
                          <td>{formatPosition(row.position)}</td>
                          <td>
                            <strong>{formatScore(row.topScore)}</strong>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <h3 className="subhead">
                Markets (last 28 days of Search Console queries)
              </h3>
              <div className="table-wrap">
                <table className="job-table">
                  <thead>
                    <tr>
                      <th>Country</th>
                      <th>Impressions</th>
                      <th>Clicks</th>
                      <th>CTR</th>
                      <th>Avg position</th>
                      <th>Open opportunities</th>
                    </tr>
                  </thead>
                  <tbody>
                    {research.markets.length === 0 ? (
                      <tr>
                        <td className="empty-cell" colSpan={6}>
                          No query data yet. Sync Search Console first.
                        </td>
                      </tr>
                    ) : (
                      research.markets.map((row) => (
                        <tr key={row.code}>
                          <td>
                            <span className="country-cell">
                              <strong>{row.name}</strong>
                              {row.target ? (
                                <span className="tag target-tag">Target</span>
                              ) : null}
                            </span>
                          </td>
                          <td>{formatNumber(row.impressions)}</td>
                          <td>{formatNumber(row.clicks)}</td>
                          <td>
                            {row.impressions > 0
                              ? formatPercent(row.ctr)
                              : "—"}
                          </td>
                          <td>{formatPosition(row.position)}</td>
                          <td>{formatNumber(row.opportunities)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        <section className="panel competitors-panel" id="competitors">
          <div className="panel-head">
            <div>
              <p className="eyebrow eyebrow-dark">Competitor research</p>
              <h2>Competitors</h2>
            </div>
          </div>

          <p className="panel-copy">
            Add competitor blog domains. Traffic Booster reads only their public
            post list (Blogger feed, WordPress REST list, RSS feed or sitemap)
            and compares post titles with your keyword opportunities. It never
            changes anything on those sites and uses no paid data.
          </p>

          <form className="competitor-form" onSubmit={handleAddCompetitor}>
            <label className="field">
              <span>Competitor domain</span>
              <input
                type="text"
                value={competitorDomain}
                onChange={(event) => setCompetitorDomain(event.target.value)}
                placeholder="example.com"
                maxLength={255}
                required
                disabled={addingCompetitor}
              />
            </label>
            <label className="field">
              <span>Label (optional)</span>
              <input
                type="text"
                value={competitorLabel}
                onChange={(event) => setCompetitorLabel(event.target.value)}
                placeholder="Main competitor"
                maxLength={120}
                disabled={addingCompetitor}
              />
            </label>
            <button
              className="button button-primary"
              type="submit"
              disabled={addingCompetitor || !research?.site}
            >
              {addingCompetitor ? "Adding..." : "Add competitor"}
            </button>
          </form>

          {!research ? (
            <p className="panel-copy">Research data is loading...</p>
          ) : (
            <div className="table-wrap">
              <table className="job-table">
                <thead>
                  <tr>
                    <th>Competitor</th>
                    <th>Public posts</th>
                    <th>Shared keywords</th>
                    <th>Competitor-only topics (your content gaps)</th>
                    <th>Last fetched</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {research.competitors.length === 0 ? (
                    <tr>
                      <td className="empty-cell" colSpan={6}>
                        No competitors yet. Add a domain above; the cron worker
                        fetches its public posts within five minutes.
                      </td>
                    </tr>
                  ) : (
                    research.competitors.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <strong>{item.domain}</strong>
                          {item.label ? (
                            <span className="competitor-meta">
                              {item.label}
                            </span>
                          ) : null}
                          {item.lastError ? (
                            <span className="job-error">{item.lastError}</span>
                          ) : null}
                        </td>
                        <td>{formatNumber(item.postCount)}</td>
                        <td>{formatNumber(item.sharedTopics)}</td>
                        <td>
                          {item.gapTopics.length === 0 ? (
                            <span>—</span>
                          ) : (
                            <ul className="gap-list">
                              {item.gapTopics.slice(0, 5).map((topic) => (
                                <li key={topic.title}>
                                  {topic.url ? (
                                    <a
                                      className="post-link"
                                      href={topic.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
                                      {topic.title}
                                    </a>
                                  ) : (
                                    topic.title
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td>{formatDate(item.lastFetchedAt)}</td>
                        <td>
                          <span className="inline-actions">
                            <button
                              className="mini-button"
                              type="button"
                              onClick={() => handleFetchCompetitor(item.id)}
                              disabled={busy === `competitor-${item.id}`}
                            >
                              {busy === `competitor-${item.id}`
                                ? "Queuing..."
                                : "Fetch now"}
                            </button>
                            <button
                              className="mini-button"
                              type="button"
                              onClick={() => handleRemoveCompetitor(item.id)}
                              disabled={busy === `competitor-${item.id}`}
                            >
                              Remove
                            </button>
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          <p className="panel-note">
            Shared keywords = tracked keywords that also appear in the
            competitor post titles. Competitor-only topics = titles that match
            a content gap in your inventory. Run the analysis again after adding
            a competitor.
          </p>
        </section>

        <section className="panel drafts-panel" id="drafts">
          <div className="panel-head">
            <div>
              <p className="eyebrow eyebrow-dark">AI content production</p>
              <h2>AI drafts</h2>
            </div>
            <div className="button-row">
              <button
                className="button button-ghost"
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
              >
                {refreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>

          <p className="panel-copy">
            Click <strong>Draft</strong> on a keyword opportunity to queue one
            original article draft. The cron worker writes it with the
            configured AI provider, runs editorial, duplicate and rights
            checks, and saves it here as a local draft. Every call is limited
            by the daily AI budget. Phase 5 publishing is manual only: approve
            a draft, then click <strong>Publish</strong>. Nothing is published
            automatically.
          </p>

          {!content ? (
            <p className="panel-copy">AI draft data is loading...</p>
          ) : (
            <>
              <dl className="detail-list content-summary">
                <div>
                  <dt>Drafts</dt>
                  <dd>{formatNumber(content.usage.totalDrafts)}</dd>
                </div>
                <div>
                  <dt>Published</dt>
                  <dd>{formatNumber(content.usage.publishedDrafts)}</dd>
                </div>
                <div>
                  <dt>Daily budget</dt>
                  <dd>${content.budget.dailyBudgetUsd.toFixed(2)}</dd>
                </div>
                <div>
                  <dt>Spent today</dt>
                  <dd>${content.budget.spentTodayUsd.toFixed(4)}</dd>
                </div>
                <div>
                  <dt>Remaining today</dt>
                  <dd>${content.budget.remainingUsd.toFixed(4)}</dd>
                </div>
              </dl>

              {!content.budget.configured ? (
                <div className="setup-callout">
                  <strong>AI content is not configured yet</strong>
                  <p>
                    Add <code>AI_API_KEY</code> and <code>AI_MODEL</code> to the
                    server <code>.env</code>, then restart the app. Optional:{" "}
                    <code>AI_API_BASE_URL</code>,{" "}
                    <code>AI_INPUT_PRICE_PER_MTOK</code> and{" "}
                    <code>AI_OUTPUT_PRICE_PER_MTOK</code>.
                  </p>
                  <p>
                    Provider: {content.budget.provider}
                    {content.budget.baseHost
                      ? ` at ${content.budget.baseHost}`
                      : ""}
                    . Estimated cost per draft: $
                    {content.budget.estimatedDraftCostUsd.toFixed(4)}.
                  </p>
                </div>
              ) : (
                <p className="panel-note">
                  Provider: {content.budget.provider} at{" "}
                  {content.budget.baseHost}, model{" "}
                  <code>{content.budget.model}</code>. Estimated cost per draft:
                  ${content.budget.estimatedDraftCostUsd.toFixed(4)}. Today:{" "}
                  {formatNumber(content.usage.todayRequests)} call(s), $
                  {content.budget.spentTodayUsd.toFixed(4)} used.
                </p>
              )}

              {!content.publishing.enabled ? (
                <div className="setup-callout">
                  <strong>Publishing to Blogger is off</strong>
                  <p>
                    Drafts stay local. To enable manual publishing, add{" "}
                    <code>PUBLISHING_ENABLED=true</code> to the server{" "}
                    <code>.env</code>, then restart the app. Automatic
                    publishing is never available.
                  </p>
                </div>
              ) : !content.publishing.bloggerConnected ? (
                <div className="setup-callout">
                  <strong>Blogger is not connected</strong>
                  <p>
                    Connect Blogger in the Blogger connection section before
                    you publish a draft.
                  </p>
                </div>
              ) : (
                <p className="panel-note">
                  Manual publishing is on. A draft goes to Blogger only after
                  you approve it and click Publish. Automatic publishing stays
                  off.
                </p>
              )}

              <div className="table-wrap">
                <table className="job-table">
                  <thead>
                    <tr>
                      <th>Draft</th>
                      <th>Keyword</th>
                      <th>Status</th>
                      <th>Words</th>
                      <th>Checks</th>
                      <th>Cost</th>
                      <th>Created</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {content.drafts.length === 0 ? (
                      <tr>
                        <td className="empty-cell" colSpan={8}>
                          No drafts yet. Click Draft on a keyword opportunity,
                          wait for the cron worker, then refresh.
                        </td>
                      </tr>
                    ) : (
                      content.drafts.map((draft) => (
                        <tr key={draft.id}>
                          <td>
                            <span className="opportunity-keyword">
                              <strong>{draft.title}</strong>
                              <span className="opportunity-reasons">
                                #{draft.id}
                                {draft.rightsVerified
                                  ? " · rights confirmed"
                                  : " · rights not confirmed"}
                              </span>
                            </span>
                          </td>
                          <td>{draft.keyword || "—"}</td>
                          <td>
                            <span
                              className={`job-status ${draftStatusClass(
                                draft.status
                              )}`}
                            >
                              {formatJobStatus(draft.status)}
                            </span>
                            {draft.publishStatus === "queued" ? (
                              <span className="opportunity-reasons">
                                Publish queued
                              </span>
                            ) : null}
                            {draft.publishStatus === "failed" &&
                            draft.publishError ? (
                              <span
                                className="job-error"
                                title={draft.publishError}
                              >
                                {draft.publishError}
                              </span>
                            ) : null}
                            {draft.bloggerUrl ? (
                              <span className="opportunity-reasons">
                                <a
                                  href={draft.bloggerUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  View live post
                                </a>
                              </span>
                            ) : null}
                          </td>
                          <td>{formatNumber(draft.wordCount)}</td>
                          <td>
                            <span
                              className={`check-badge ${
                                draft.checks.passed
                                  ? "check-pass"
                                  : "check-fail"
                              }`}
                            >
                              {draft.checks.passedCount}/{draft.checks.total}
                              {" "}
                              passed
                            </span>
                            <span className="opportunity-reasons">
                              Quality {formatScore(draft.qualityScore)}/100
                            </span>
                          </td>
                          <td>${draft.costUsd.toFixed(4)}</td>
                          <td>{formatDate(draft.createdAt)}</td>
                          <td>
                            <span className="inline-actions">
                              <button
                                className="mini-button"
                                type="button"
                                onClick={() => handleOpenDraft(draft.id)}
                                disabled={busy === `open-${draft.id}`}
                              >
                                {busy === `open-${draft.id}`
                                  ? "Opening..."
                                  : "Open"}
                              </button>
                              {!draft.bloggerPostId &&
                              draft.status !== "approved" ? (
                                <button
                                  className="mini-button"
                                  type="button"
                                  onClick={() =>
                                    handleDraftStatus(draft.id, "approved")
                                  }
                                  disabled={busy === `draftrow-${draft.id}`}
                                  title="Confirm you checked accuracy and rights"
                                >
                                  Approve
                                </button>
                              ) : null}
                              {!draft.bloggerPostId &&
                              draft.status !== "rejected" ? (
                                <button
                                  className="mini-button"
                                  type="button"
                                  onClick={() =>
                                    handleDraftStatus(draft.id, "rejected")
                                  }
                                  disabled={busy === `draftrow-${draft.id}`}
                                >
                                  Reject
                                </button>
                              ) : null}
                              {draft.status === "approved" &&
                              !draft.bloggerPostId &&
                              draft.publishStatus !== "queued" &&
                              content.publishing.enabled ? (
                                <button
                                  className="mini-button"
                                  type="button"
                                  onClick={() => handlePublishDraft(draft)}
                                  disabled={busy === `publish-${draft.id}`}
                                  title="Send this approved draft to Blogger"
                                >
                                  {busy === `publish-${draft.id}`
                                    ? "Queuing..."
                                    : draft.publishStatus === "failed"
                                      ? "Publish again"
                                      : "Publish"}
                                </button>
                              ) : null}
                              {!draft.bloggerPostId &&
                              draft.publishStatus !== "queued" ? (
                                <button
                                  className="mini-button"
                                  type="button"
                                  onClick={() => handleDeleteDraft(draft.id)}
                                  disabled={busy === `draftrow-${draft.id}`}
                                >
                                  Delete
                                </button>
                              ) : null}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {openDraft ? (
                <div className="draft-preview">
                  <div className="draft-preview-head">
                    <div>
                      <p className="eyebrow eyebrow-dark">
                        Draft #{openDraft.id} preview
                      </p>
                      <h3>{openDraft.title}</h3>
                      <p className="panel-note">
                        Keyword: {openDraft.keyword || "—"} · Model:{" "}
                        {openDraft.aiModel || "—"} ·{" "}
                        {formatNumber(openDraft.wordCount)} words · $
                        {openDraft.costUsd.toFixed(4)}
                      </p>
                    </div>
                    <button
                      className="button button-ghost"
                      type="button"
                      onClick={() => setOpenDraft(null)}
                    >
                      Close
                    </button>
                  </div>
                  {openDraft.bloggerUrl ? (
                    <p className="panel-note">
                      Published to Blogger:{" "}
                      <a
                        href={openDraft.bloggerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {openDraft.bloggerUrl}
                      </a>
                      {openDraft.publishedAt
                        ? ` on ${formatDate(openDraft.publishedAt)}`
                        : ""}
                      {openDraft.checksOverride
                        ? " · published with a check override"
                        : ""}
                    </p>
                  ) : openDraft.publishStatus === "queued" ? (
                    <p className="panel-note">
                      Publish queued. The cron worker sends this draft to
                      Blogger within five minutes.
                    </p>
                  ) : openDraft.publishStatus === "failed" &&
                    openDraft.publishError ? (
                    <p className="panel-note">
                      Last publish attempt failed: {openDraft.publishError}
                    </p>
                  ) : null}
                  <p className="draft-meta">
                    <strong>Meta description:</strong>{" "}
                    {openDraft.metaDescription || "—"}
                  </p>
                  <ul className="check-list">
                    {openDraft.checks.items.map((check) => (
                      <li
                        key={check.id}
                        className={check.passed ? "check-pass" : "check-fail"}
                      >
                        <strong>
                          {check.passed ? "Pass" : "Check"}: {check.label}
                        </strong>
                        <span>{check.detail}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="panel-note">
                    {openDraft.checks.rightsNote ||
                      "A human must confirm accuracy and rights before approval."}{" "}
                    {openDraft.bloggerUrl
                      ? "This draft is live on Blogger. The text below is the local copy."
                      : "Nothing is sent to Blogger until you approve this draft and click Publish."}
                  </p>
                  <div
                    className="draft-body"
                    dangerouslySetInnerHTML={{
                      __html: openDraft.contentHtml || ""
                    }}
                  />
                </div>
              ) : null}

              <p className="panel-note">
                Approve means you checked accuracy and rights yourself. Publish
                sends the approved draft to Blogger once, after you confirm.
                Drafts that failed a check need a written override reason.
                Automatic publishing is never available.
              </p>
            </>
          )}
        </section>

        <section className="panel provider-panel" id="google">
          <div className="panel-head">
            <div>
              <p className="eyebrow eyebrow-dark">Read-only insights</p>
              <h2>Google integrations</h2>
            </div>
          </div>

          <p className="panel-copy">
            Search Console and Google Analytics 4 only read traffic data. They
            never change your blog, ads or analytics settings. Each one uses its
            own Google sign-in and permission.
          </p>

          {!site ? (
            <p className="panel-copy">
              Register your website first in the Blogger connection section.
            </p>
          ) : (
            <div className="provider-grid">
              <article
                className={`connection-box ${
                  scConnected ? "connection-box-good" : ""
                }`}
              >
                <div className="connection-top">
                  <div>
                    <span className="connection-kicker">Google Search Console</span>
                    <h3>
                      {scConnected
                        ? scIntegration?.externalId || "Connected"
                        : "Connect the property that tracks your search traffic"}
                    </h3>
                  </div>
                  <span
                    className={`status-chip ${
                      scConnected ? "status-chip-live" : "status-chip-idle"
                    }`}
                  >
                    <span
                      className={scConnected ? "live-dot" : "idle-dot"}
                      aria-hidden="true"
                    />
                    {scConnected ? "Connected" : "Not connected"}
                  </span>
                </div>

                {scConnected && scIntegration ? (
                  <>
                    <dl className="detail-list">
                      <div>
                        <dt>Property</dt>
                        <dd>{scIntegration.externalId || "Not available"}</dd>
                      </div>
                      <div>
                        <dt>Access</dt>
                        <dd>{scIntegration.metadata?.permissionLevel || "Read-only"}</dd>
                      </div>
                      <div>
                        <dt>Last synced</dt>
                        <dd>{formatDate(scIntegration.lastSyncedAt)}</dd>
                      </div>
                    </dl>
                    {scIntegration.lastError ? (
                      <p className="mini-warning">{scIntegration.lastError}</p>
                    ) : null}
                    <div className="button-row">
                      <button
                        className="button button-primary"
                        type="button"
                        onClick={() =>
                          handleTestProvider(
                            "sc-test",
                            "/api/integrations/search-console/test"
                          )
                        }
                        disabled={busy === "sc-test"}
                      >
                        {busy === "sc-test" ? "Testing..." : "Test connection"}
                      </button>
                      <button
                        className="button button-ghost"
                        type="button"
                        onClick={() =>
                          handleQueueAction(
                            "sc-sync",
                            "/api/integrations/search-console/sync",
                            { siteId: site.id }
                          )
                        }
                        disabled={busy === "sc-sync"}
                      >
                        {busy === "sc-sync" ? "Queuing..." : "Sync now"}
                      </button>
                      <a className="button button-ghost" href={scConnectHref}>
                        Reconnect
                      </a>
                    </div>
                  </>
                ) : data.googleOAuthConfigured ? (
                  <>
                    <p className="panel-copy">
                      Google asks for read-only Search Console access. Traffic
                      Booster finds the property that matches your website and
                      imports daily clicks, impressions and positions by country.
                    </p>
                    <a className="button button-primary" href={scConnectHref}>
                      Connect Search Console <span aria-hidden="true">&rarr;</span>
                    </a>
                  </>
                ) : (
                  <div className="setup-callout">
                    <strong>Google OAuth is not configured yet</strong>
                    <p>
                      Add <code>GOOGLE_CLIENT_ID</code> and{" "}
                      <code>GOOGLE_CLIENT_SECRET</code> to the server{" "}
                      <code>.env</code>, then restart the app.
                    </p>
                    <p>
                      Authorized redirect URI:
                      <code>
                        {data.googleRedirectUris.searchConsole ||
                          "https://YOUR-APP-DOMAIN/api/integrations/search-console/callback"}
                      </code>
                    </p>
                  </div>
                )}

                {!scConnected && data.googleOAuthConfigured ? (
                  <p className="panel-note">
                    Add this Authorized redirect URI in Google Cloud:
                    <code>{data.googleRedirectUris.searchConsole}</code>
                  </p>
                ) : null}
              </article>

              <article
                className={`connection-box ${
                  gaConnected ? "connection-box-good" : ""
                }`}
              >
                <div className="connection-top">
                  <div>
                    <span className="connection-kicker">Google Analytics 4</span>
                    <h3>
                      {gaConnected
                        ? gaIntegration?.metadata?.displayName ||
                          gaIntegration?.externalId ||
                          "Connected"
                        : "Connect the GA4 property installed on your blog"}
                    </h3>
                  </div>
                  <span
                    className={`status-chip ${
                      gaConnected ? "status-chip-live" : "status-chip-idle"
                    }`}
                  >
                    <span
                      className={gaConnected ? "live-dot" : "idle-dot"}
                      aria-hidden="true"
                    />
                    {gaConnected ? "Connected" : "Not connected"}
                  </span>
                </div>

                {gaConnected && gaIntegration ? (
                  <>
                    <dl className="detail-list">
                      <div>
                        <dt>Property</dt>
                        <dd>{gaIntegration.externalId || "Not available"}</dd>
                      </div>
                      <div>
                        <dt>Account</dt>
                        <dd>{gaIntegration.metadata?.account || "Not available"}</dd>
                      </div>
                      <div>
                        <dt>Last synced</dt>
                        <dd>{formatDate(gaIntegration.lastSyncedAt)}</dd>
                      </div>
                    </dl>
                    {gaIntegration.lastError ? (
                      <p className="mini-warning">{gaIntegration.lastError}</p>
                    ) : null}
                    <div className="button-row">
                      <button
                        className="button button-primary"
                        type="button"
                        onClick={() =>
                          handleTestProvider("ga-test", "/api/integrations/ga4/test")
                        }
                        disabled={busy === "ga-test"}
                      >
                        {busy === "ga-test" ? "Testing..." : "Test connection"}
                      </button>
                      <button
                        className="button button-ghost"
                        type="button"
                        onClick={() =>
                          handleQueueAction("ga-sync", "/api/integrations/ga4/sync", {
                            siteId: site.id
                          })
                        }
                        disabled={busy === "ga-sync"}
                      >
                        {busy === "ga-sync" ? "Queuing..." : "Sync now"}
                      </button>
                      <a className="button button-ghost" href={gaConnectHref}>
                        Reconnect
                      </a>
                    </div>
                  </>
                ) : data.googleOAuthConfigured ? (
                  <>
                    <p className="panel-copy">
                      Google asks for read-only Analytics access. Traffic Booster
                      matches the GA4 property whose web stream points to your
                      website and imports sessions and users by country.
                    </p>
                    <a className="button button-primary" href={gaConnectHref}>
                      Connect Google Analytics <span aria-hidden="true">&rarr;</span>
                    </a>
                  </>
                ) : (
                  <div className="setup-callout">
                    <strong>Google OAuth is not configured yet</strong>
                    <p>
                      Add <code>GOOGLE_CLIENT_ID</code> and{" "}
                      <code>GOOGLE_CLIENT_SECRET</code> to the server{" "}
                      <code>.env</code>, then restart the app.
                    </p>
                    <p>
                      Authorized redirect URI:
                      <code>
                        {data.googleRedirectUris.ga4 ||
                          "https://YOUR-APP-DOMAIN/api/integrations/ga4/callback"}
                      </code>
                    </p>
                  </div>
                )}

                {!gaConnected && data.googleOAuthConfigured ? (
                  <p className="panel-note">
                    Add this Authorized redirect URI in Google Cloud:
                    <code>{data.googleRedirectUris.ga4}</code>
                  </p>
                ) : null}
              </article>
            </div>
          )}
        </section>

        <section className="panel content-panel" id="content">
          <div className="panel-head">
            <div>
              <p className="eyebrow eyebrow-dark">Existing Blogger content</p>
              <h2>Content inventory</h2>
            </div>
            <div className="button-row">
              <button
                className="button button-primary"
                type="button"
                onClick={() =>
                  handleQueueAction("import", "/api/integrations/blogger/import", {
                    siteId: site?.id
                  })
                }
                disabled={!connected || busy === "import"}
              >
                {busy === "import" ? "Queuing..." : "Import existing posts"}
              </button>
            </div>
          </div>

          <p className="panel-copy">
            &ldquo;Import existing posts&rdquo; reads your Blogger post list
            (title, URL, status, labels and dates) into the local database for
            analysis. It is read-only: post bodies are not fetched and nothing
            on the blog changes. The cron worker runs the import within five
            minutes.
          </p>

          <dl className="detail-list content-summary">
            <div>
              <dt>Imported posts</dt>
              <dd>{formatNumber(data.content.importedPosts)}</dd>
            </div>
            <div>
              <dt>Last import</dt>
              <dd>{formatDate(data.content.lastImportAt)}</dd>
            </div>
            <div>
              <dt>Blogger connection</dt>
              <dd>{connected ? "Connected (read-only)" : "Not connected"}</dd>
            </div>
          </dl>

          <div className="table-wrap">
            <table className="job-table">
              <thead>
                <tr>
                  <th>Post</th>
                  <th>Status</th>
                  <th>Labels</th>
                  <th>Published</th>
                </tr>
              </thead>
              <tbody>
                {data.content.recentPosts.length === 0 ? (
                  <tr>
                    <td className="empty-cell" colSpan={4}>
                      No posts imported yet. Connect Blogger, then click Import
                      existing posts.
                    </td>
                  </tr>
                ) : (
                  data.content.recentPosts.map((post) => (
                    <tr key={post.id}>
                      <td>
                        {post.url ? (
                          <a
                            className="post-link"
                            href={post.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {post.title}
                          </a>
                        ) : (
                          post.title
                        )}
                      </td>
                      <td>
                        <span className="job-status job-status-pending">
                          {formatJobStatus(post.status)}
                        </span>
                      </td>
                      <td>
                        {post.labels.length > 0
                          ? post.labels.slice(0, 4).join(", ")
                          : "—"}
                      </td>
                      <td>
                        {post.publishedAt ? formatDate(post.publishedAt) : "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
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
                        <span className="connection-kicker">Blogger connection verified</span>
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
                        <dd>Read-only sync, manual publish</dd>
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
                      token encrypted. Sync stays read-only. A new post appears
                      only after you approve a draft and click Publish.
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
                  Your existing Blogger posts and theme stay untouched. In
                  Phase 5 an approved draft goes live only after you click
                  Publish. Automatic publishing stays off.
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
                  <span>
                    A draft goes to Blogger only after you approve it and click
                    Publish. Nothing is scheduled or published for you.
                  </span>
                </div>
                <span className="value-chip value-chip-off">Off</span>
              </li>
              <li>
                <div>
                  <strong>Manual Blogger publishing</strong>
                  <span>
                    Approved drafts with a rights confirmation can be published
                    once. Failed checks need a written override reason.
                  </span>
                </div>
                <span
                  className={`value-chip ${
                    data.settings.publishingEnabled ? "" : "value-chip-off"
                  }`}
                >
                  {data.settings.publishingEnabled ? "Manual only" : "Disabled"}
                </span>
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
                    Each draft checks the budget first and stops when the limit
                    is reached.
                  </span>
                </div>
                <span
                  className={`value-chip ${
                    data.settings.dailyAiBudgetUsd > 0
                      ? ""
                      : "value-chip-off"
                  }`}
                >
                  ${data.settings.dailyAiBudgetUsd.toFixed(2)} / day
                </span>
              </li>
              <li>
                <div>
                  <strong>AI agents</strong>
                  <span>
                    AI writes drafts only, after you click Draft on one
                    opportunity. It never approves or publishes a draft.
                  </span>
                </div>
                <span className="value-chip">Drafts only</span>
              </li>
              <li>
                <div>
                  <strong>Social distribution</strong>
                  <span>
                    A human clicks Share on one live post. One post goes to
                    one channel at most once, within the daily limit.
                    Automatic sharing is never available.
                  </span>
                </div>
                <span
                  className={`value-chip ${
                    data.settings.socialShareEnabled ? "" : "value-chip-off"
                  }`}
                >
                  {data.settings.socialShareEnabled
                    ? "Manual only"
                    : "Disabled"}
                </span>
              </li>
              <li>
                <div>
                  <strong>Traffic sources</strong>
                  <span>
                    Organic search, direct visits and real social referrals.
                    No fake visits, traffic exchanges or click rewards.
                  </span>
                </div>
                <span className="value-chip">Organic only</span>
              </li>
            </ul>

            <div className="guardrail-note">
              <strong>Phase 6 goal</strong>
              <p>
                Share live posts on channels you control, one manual click at
                a time. A human chooses every post and channel. Nothing is
                shared automatically, and no paid traffic is used.
              </p>
            </div>
          </section>
        </div>

        <section className="panel" id="social">
          <div className="panel-head">
            <div>
              <p className="eyebrow eyebrow-dark">Phase 6 &middot; social distribution</p>
              <h2>Social distribution</h2>
            </div>
            <div className="button-row">
              <button
                className="button button-ghost"
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
              >
                {refreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>

          <p className="panel-copy">
            Pick one live Blogger post and click <strong>Share</strong> for a
            connected channel. The cron worker sends one short message with
            the post title and link. Sharing is manual only: one post goes to
            one channel at most once, with a daily limit per channel. No
            automatic sharing, no fake visits and no paid promotion.
          </p>

          {!social ? (
            <p className="panel-copy">Social data is loading...</p>
          ) : (
            <>
              <dl className="detail-list content-summary">
                <div>
                  <dt>Shared posts</dt>
                  <dd>{formatNumber(social.usage.sentShares)}</dd>
                </div>
                <div>
                  <dt>Shares today</dt>
                  <dd>{formatNumber(social.usage.todayShares)}</dd>
                </div>
                <div>
                  <dt>Failed shares</dt>
                  <dd>{formatNumber(social.usage.failedShares)}</dd>
                </div>
                <div>
                  <dt>Daily limit</dt>
                  <dd>{social.settings.dailyLimit} per channel</dd>
                </div>
              </dl>

              {!social.settings.enabled ? (
                <div className="setup-callout">
                  <strong>Social sharing is off</strong>
                  <p>
                    To enable manual sharing, add{" "}
                    <code>SOCIAL_SHARE_ENABLED=true</code> to the server{" "}
                    <code>.env</code>, then restart the app. Automatic sharing
                    is never available.
                  </p>
                </div>
              ) : (
                <p className="panel-note">
                  Manual sharing is on. A post is sent only after you click
                  Share and confirm. Automatic sharing stays off.
                </p>
              )}

              <div className="table-wrap">
                <table className="job-table">
                  <thead>
                    <tr>
                      <th>Channel</th>
                      <th>Status</th>
                      <th>Account</th>
                      <th>Shares today</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {social.channels.map((channel) => (
                      <tr key={channel.key}>
                        <td>
                          <strong>{channel.label}</strong>
                        </td>
                        <td>
                          <span
                            className={`job-status ${
                              channel.configured
                                ? "job-status-completed"
                                : "job-status-pending"
                            }`}
                          >
                            {channel.configured ? "Configured" : "Not configured"}
                          </span>
                        </td>
                        <td>
                          {channel.account || "—"}
                          {!channel.configured ? (
                            <span className="opportunity-reasons">
                              Add {channel.requiredKeys.join(", ")} to .env
                            </span>
                          ) : null}
                        </td>
                        <td>
                          {formatNumber(channel.dailyCount)} / {channel.dailyLimit}
                        </td>
                        <td>
                          {channel.configured ? (
                            <button
                              className="mini-button"
                              type="button"
                              onClick={() => handleTestSocialChannel(channel.key)}
                              disabled={busy === `social-test-${channel.key}`}
                            >
                              {busy === `social-test-${channel.key}`
                                ? "Testing..."
                                : "Test connection"}
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="table-wrap">
                <table className="job-table">
                  <thead>
                    <tr>
                      <th>Live post</th>
                      <th>Published</th>
                      {social.channels.map((channel) => (
                        <th key={channel.key}>{channel.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {social.posts.length === 0 ? (
                      <tr>
                        <td className="empty-cell" colSpan={2 + social.channels.length}>
                          No live posts yet. Import your Blogger posts or
                          publish a draft first, then refresh.
                        </td>
                      </tr>
                    ) : (
                      social.posts.map((post) => (
                        <tr key={post.id}>
                          <td>
                            <a
                              className="post-link"
                              href={post.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {post.title}
                            </a>
                          </td>
                          <td>
                            {post.publishedAt ? formatDate(post.publishedAt) : "—"}
                          </td>
                          {social.channels.map((channel) => {
                            const state = post.shares[channel.key];
                            return (
                              <td key={channel.key}>
                                {state === "sent" ? (
                                  <span className="job-status job-status-completed">
                                    Shared
                                  </span>
                                ) : !social.settings.enabled ||
                                  !channel.configured ? (
                                  <span className="opportunity-reasons">
                                    {state === "queued" ? "Queued" : "—"}
                                  </span>
                                ) : state === "queued" ? (
                                  <span className="job-status job-status-pending">
                                    Queued
                                  </span>
                                ) : (
                                  <button
                                    className="mini-button"
                                    type="button"
                                    onClick={() =>
                                      handleSharePost(post.id, channel.key)
                                    }
                                    disabled={
                                      busy ===
                                      `social-share-${post.id}-${channel.key}`
                                    }
                                    title={`Share this post on ${channel.label}`}
                                  >
                                    {busy ===
                                    `social-share-${post.id}-${channel.key}`
                                      ? "Queuing..."
                                      : state === "failed"
                                        ? "Retry"
                                        : "Share"}
                                  </button>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="table-wrap">
                <table className="job-table">
                  <thead>
                    <tr>
                      <th>Share</th>
                      <th>Post</th>
                      <th>Channel</th>
                      <th>Status</th>
                      <th>Requested</th>
                      <th>Shared</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {social.shares.length === 0 ? (
                      <tr>
                        <td className="empty-cell" colSpan={7}>
                          No social shares yet. Pick a live post above and
                          click Share.
                        </td>
                      </tr>
                    ) : (
                      social.shares.map((share) => {
                        const channel = social.channels.find(
                          (item) => item.key === share.channel
                        );
                        return (
                          <tr key={share.id}>
                            <td className="mono-cell">#{share.id}</td>
                            <td>{share.postTitle}</td>
                            <td>{channel ? channel.label : share.channel}</td>
                            <td>
                              <span
                                className={`job-status ${draftStatusClass(
                                  share.status === "sent"
                                    ? "published"
                                    : share.status === "failed"
                                      ? "rejected"
                                      : "draft"
                                )}`}
                              >
                                {formatJobStatus(share.status)}
                              </span>
                              {share.errorMessage ? (
                                <span
                                  className="job-error"
                                  title={share.errorMessage}
                                >
                                  {share.errorMessage}
                                </span>
                              ) : null}
                            </td>
                            <td>{formatDate(share.requestedAt)}</td>
                            <td>
                              {share.sharedAt ? formatDate(share.sharedAt) : "—"}
                            </td>
                            <td>
                              {share.externalUrl ? (
                                <a
                                  className="post-link"
                                  href={share.externalUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  View post
                                </a>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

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
            The queue holds safe <code>system.noop</code> tests, Google report
            and query syncs, the existing post import, keyword research
            analysis, competitor public post fetches, AI draft generation,
            manual Blogger publishing and manual social sharing. AI drafts are
            saved locally only. The only job that changes Blogger is{" "}
            <code>blogger.publish</code>, and it runs after you approve a draft
            and click Publish. The only job that posts to a social channel is{" "}
            <code>social.share</code>, and it runs after you click Share on one
            live post. The cPanel cron worker processes jobs within five
            minutes and also queues a daily refresh and analysis for connected
            Google providers.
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
