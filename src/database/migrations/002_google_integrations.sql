-- Traffic Booster Phase 2 schema: Search Console, GA4 and existing content import

ALTER TABLE integrations
  ADD COLUMN metadata JSON NULL,
  ADD COLUMN last_synced_at DATETIME NULL;

-- OAuth states are now shared by Blogger, Search Console and GA4.
ALTER TABLE oauth_states
  ADD COLUMN provider VARCHAR(50) NOT NULL DEFAULT 'blogger';

-- Read-only inventory of existing Blogger posts (imported for analysis only).
CREATE TABLE IF NOT EXISTS blogger_posts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  blogger_post_id VARCHAR(100) NOT NULL,
  title VARCHAR(500) NOT NULL,
  url TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'live',
  labels JSON NULL,
  published_at DATETIME NULL,
  updated_at_remote DATETIME NULL,
  imported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_blogger_posts_site_post (site_id, blogger_post_id),
  INDEX idx_blogger_posts_site_published (site_id, published_at),
  CONSTRAINT fk_blogger_posts_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Google Search Console performance by day and country (ISO alpha-2, 'ZZ' = unknown).
CREATE TABLE IF NOT EXISTS search_console_daily (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  metric_date DATE NOT NULL,
  country CHAR(2) NOT NULL DEFAULT 'ZZ',
  clicks INT UNSIGNED NOT NULL DEFAULT 0,
  impressions INT UNSIGNED NOT NULL DEFAULT 0,
  ctr DECIMAL(7,4) NOT NULL DEFAULT 0,
  position DECIMAL(6,2) NOT NULL DEFAULT 0,
  synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_search_console_daily (site_id, metric_date, country),
  CONSTRAINT fk_search_console_daily_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Google Analytics 4 traffic by day and country (ISO alpha-2, 'ZZ' = unknown).
CREATE TABLE IF NOT EXISTS analytics_daily (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  metric_date DATE NOT NULL,
  country CHAR(2) NOT NULL DEFAULT 'ZZ',
  sessions INT UNSIGNED NOT NULL DEFAULT 0,
  users INT UNSIGNED NOT NULL DEFAULT 0,
  pageviews INT UNSIGNED NOT NULL DEFAULT 0,
  engaged_sessions INT UNSIGNED NOT NULL DEFAULT 0,
  synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_analytics_daily (site_id, metric_date, country),
  CONSTRAINT fk_analytics_daily_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
