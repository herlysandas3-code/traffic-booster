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
    publishedArticles: number;
    pendingJobs: number;
    runningJobs: number;
    completedJobs: number;
    failedJobs: number;
    importedPosts: number;
    socialSharesSent?: number;
    socialSharesQueued?: number;
  };
  content: {
    importedPosts: number;
    lastImportAt: string | null;
    recentPosts: BloggerPost[];
  };
  recentJobs: AutomationJob[];
  settings: {
    autoPublish: boolean;
    publishingEnabled: boolean;
    publishingMode: string;
    socialShareEnabled?: boolean;
    socialShareMode?: string;
    autoShare?: boolean;
    socialDailyLimit?: number;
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

export type ResearchOpportunity = {
  id: number;
  type: string;
  keyword: string;
  page: string | null;
  country: string;
  countryName: string;
  target: boolean;
  intent: string;
  cluster: string | null;
  score: number;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  reasons: string[];
  status: string;
  updatedAt: string;
};

export type ResearchCluster = {
  cluster: string;
  keywords: number;
  opportunities: number;
  impressions: number;
  clicks: number;
  position: number;
  topScore: number;
};

export type ResearchMarket = {
  code: string;
  name: string;
  target: boolean;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  opportunities: number;
};

export type CompetitorGapTopic = {
  title: string;
  url: string | null;
};

export type ResearchCompetitor = {
  id: number;
  domain: string;
  label: string | null;
  isActive: boolean;
  postCount: number;
  lastFetchedAt: string | null;
  lastError: string | null;
  sharedTopics: number;
  gapTopics: CompetitorGapTopic[];
};

export type AiCheckItem = {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
};

export type AiDraftChecks = {
  passed: boolean;
  total: number;
  passedCount: number;
  qualityScore: number;
  rightsNote: string;
  items: AiCheckItem[];
};

export type AiBudget = {
  configured: boolean;
  provider: string;
  model: string | null;
  baseHost: string;
  pricing: {
    inputPerMillionUsd: number;
    outputPerMillionUsd: number;
  };
  dailyBudgetUsd: number;
  spentTodayUsd: number;
  remainingUsd: number;
  estimatedDraftCostUsd: number;
  todayRequests: number;
};

export type AiDraft = {
  id: number;
  opportunityId: number | null;
  keyword: string | null;
  title: string;
  slug?: string | null;
  status: string;
  metaDescription: string;
  wordCount: number;
  qualityScore: number;
  rightsVerified: boolean;
  aiModel: string | null;
  costUsd: number;
  publishStatus: string;
  publishError: string | null;
  publishedAt: string | null;
  bloggerPostId: string | null;
  bloggerUrl: string | null;
  checksOverride: boolean;
  checks: AiDraftChecks;
  createdAt: string;
  updatedAt: string;
  contentHtml?: string;
};

export type PublishingStatus = {
  enabled: boolean;
  mode: string;
  autoPublish: boolean;
  minOverrideReasonLength: number;
  bloggerConnected: boolean;
  blogId: string | null;
};

export type ContentReport = {
  site: { id: number; name: string; websiteUrl: string } | null;
  publishing: PublishingStatus;
  budget: AiBudget;
  usage: {
    totalDrafts: number;
    publishedDrafts: number;
    totalCostUsd: number;
    todayRequests: number;
    todayCostUsd: number;
  };
  drafts: AiDraft[];
};

export type SocialChannel = {
  key: string;
  label: string;
  configured: boolean;
  account: string | null;
  requiredKeys: string[];
  dailyCount: number;
  dailyLimit: number;
};

export type SocialShare = {
  id: number;
  bloggerPostId: string;
  postTitle: string;
  postUrl: string;
  channel: string;
  message: string;
  note: string;
  status: string;
  externalPostId: string | null;
  externalUrl: string | null;
  errorMessage: string | null;
  attempts: number;
  requestedAt: string;
  sharedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SocialPost = {
  id: number;
  bloggerPostId: string;
  title: string;
  url: string;
  publishedAt: string | null;
  shares: Record<string, string>;
};

export type SocialReport = {
  site: { id: number; name: string; websiteUrl: string } | null;
  settings: {
    enabled: boolean;
    mode: string;
    autoShare: boolean;
    dailyLimit: number;
  };
  channels: SocialChannel[];
  posts: SocialPost[];
  shares: SocialShare[];
  usage: {
    totalShares: number;
    sentShares: number;
    failedShares: number;
    todayShares: number;
  };
};

export type ResearchReport = {
  site: { id: number; name: string; websiteUrl: string } | null;
  window: { from: string; to: string; days: number };
  connected: boolean;
  keywordsIndexed: number;
  lastAnalysisAt: string | null;
  summary: {
    opportunities: number;
    planned: number;
    byType: { type: string; count: number }[];
    byIntent: { intent: string; count: number }[];
  };
  opportunities: ResearchOpportunity[];
  clusters: ResearchCluster[];
  markets: ResearchMarket[];
  competitors: ResearchCompetitor[];
};
