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

export type BloggerIntegration = {
  id: number;
  siteId: number;
  provider: string;
  accountEmail: string | null;
  externalId: string | null;
  status: string;
  lastError: string | null;
  lastConnectedAt: string | null;
  updatedAt: string;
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
  integration: BloggerIntegration | null;
  stats: {
    articles: number;
    pendingJobs: number;
    runningJobs: number;
    completedJobs: number;
    failedJobs: number;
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
