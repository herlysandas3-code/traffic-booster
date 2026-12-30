export type User = {
  id: number;
  email: string;
  role: string;
};

export type Site = {
  id: number;
  name: string;
  websiteUrl: string;
  platform: string;
  externalBlogId: string | null;
  adNetwork: string | null;
  timezone: string;
  createdAt?: string;
};

export type SyncInfo = {
  at: string;
  rows: number;
  from: string | null;
  to: string | null;
};

export type IntegrationMetadata = {
  property?: string;
  displayName?: string;
  account?: string;
  permissionLevel?: string | null;
  lastSync?: SyncInfo | null;
  [key: string]: unknown;
};

export type Integration = {
  id: number;
  siteId: number;
  provider: string;
  accountEmail: string | null;
  externalId: string | null;
  status: string;
  lastError: string | null;
  lastConnectedAt: string | null;
  lastSyncedAt: string | null;
  metadata: IntegrationMetadata | null;
  updatedAt: string;
};

export type BloggerPost = {
  id: number;
  bloggerPostId: string;
  title: string;
  url: string | null;
  status: string;
  labels: string[];
  publishedAt: string | null;
  importedAt: string;
};

export type AutomationJob = {
  id: number;
  jobType: string;
  status: "pending" | "running" | "completed" | "failed" | string;
  attempts: number;
  maxAttempts: number;
  scheduledAt: string;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
  createdAt: string;
};

export type Overview = {
  application: {
    name: string;
    version: string;
    phase: number;
  };
  site: Site | null;
  integration: Integration | null;
  integrations: {
    blogger: Integration | null;
    search_console: Integration | null;
    ga4: Integration | null;
  };
  stats: {
    articles: number;
    pendingJobs: number;
    runningJobs: number;
    completedJobs: number;
    failedJobs: number;
    importedPosts: number;
  };
  content: {
    importedPosts: number;
    lastImportAt: string | null;
    recentPosts: BloggerPost[];
  };
  recentJobs: AutomationJob[];
  settings: {
    autoPublish: boolean;
    paidTraffic: boolean;
    targetCountries: string[];
    dailyAiBudgetUsd: number;
    timezone: string;
  };
  googleOAuthConfigured: boolean;
  googleRedirectUris: {
    blogger: string;
    searchConsole: string;
    ga4: string;
  };
};

export type SiteTestResult = {
  success: boolean;
  message: string;
  blog: {
    id: string;
    name: string;
    url: string;
  };
};

export type CountryRow = {
  code: string;
  name: string;
  target: boolean;
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  sessions?: number;
  users?: number;
  pageviews?: number;
};

export type AnalyticsReport = {
  site: { id: number; name: string; websiteUrl: string } | null;
  range: { days: number; from: string; to: string };
  targetCountries: string[];
  searchConsole: {
    connected: boolean;
    property: string | null;
    lastSyncedAt: string | null;
    lastSync: SyncInfo | null;
    hasData: boolean;
    summary: {
      clicks: number;
      impressions: number;
      ctr: number;
      position: number;
    };
    daily: { date: string; clicks: number; impressions: number }[];
    countries: CountryRow[];
  };
  ga4: {
    connected: boolean;
    property: string | null;
    propertyName: string | null;
    lastSyncedAt: string | null;
    lastSync: SyncInfo | null;
    hasData: boolean;
    summary: {
      sessions: number;
      users: number;
      pageviews: number;
      engagedSessions: number;
    };
    daily: { date: string; sessions: number; users: number }[];
    countries: CountryRow[];
  };
};
