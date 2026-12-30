-- Traffic Booster Phase 3 schema: keyword research, opportunity scoring and competitor topics

-- Read-only Search Console query report, by day, query, page and country.
-- query/page are stored as text; hashes make the unique key small and stable.
CREATE TABLE IF NOT EXISTS search_console_queries (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  metric_date DATE NOT NULL,
  query_hash CHAR(64) NOT NULL,
  page_hash CHAR(64) NOT NULL,
  query_text VARCHAR(500) NOT NULL,
  page_url VARCHAR(768) NOT NULL DEFAULT '',
  country CHAR(2) NOT NULL DEFAULT 'ZZ',
  clicks INT UNSIGNED NOT NULL DEFAULT 0,
  impressions INT UNSIGNED NOT NULL DEFAULT 0,
  ctr DECIMAL(7,4) NOT NULL DEFAULT 0,
  position DECIMAL(6,2) NOT NULL DEFAULT 0,
  synced_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_sc_queries (site_id, metric_date, query_hash, page_hash, country),
  INDEX idx_sc_queries_site_date (site_id, metric_date),
  CONSTRAINT fk_sc_queries_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Scored keyword opportunities from the last analysis run.
-- status: new | planned | ignored | done. The status survives later analyses.
CREATE TABLE IF NOT EXISTS keyword_opportunities (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  fingerprint CHAR(64) NOT NULL,
  opportunity_type VARCHAR(40) NOT NULL,
  keyword VARCHAR(500) NOT NULL,
  page_url VARCHAR(768) NOT NULL DEFAULT '',
  country CHAR(2) NOT NULL DEFAULT 'ZZ',
  intent VARCHAR(30) NOT NULL DEFAULT 'unknown',
  cluster VARCHAR(255) NULL,
  score DECIMAL(6,2) NOT NULL DEFAULT 0,
  clicks INT UNSIGNED NOT NULL DEFAULT 0,
  impressions INT UNSIGNED NOT NULL DEFAULT 0,
  ctr DECIMAL(7,4) NOT NULL DEFAULT 0,
  position DECIMAL(6,2) NOT NULL DEFAULT 0,
  reasons JSON NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'new',
  last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_opportunities_site_fingerprint (site_id, fingerprint),
  INDEX idx_opportunities_site_score (site_id, score),
  INDEX idx_opportunities_site_status (site_id, status),
  CONSTRAINT fk_opportunities_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Competitor blogs watched through their public feeds or sitemaps (read-only).
CREATE TABLE IF NOT EXISTS competitors (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  domain VARCHAR(255) NOT NULL,
  label VARCHAR(255) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_fetched_at DATETIME NULL,
  last_error VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_competitors_site_domain (site_id, domain),
  CONSTRAINT fk_competitors_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Public post titles and URLs collected from each competitor blog.
CREATE TABLE IF NOT EXISTS competitor_posts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  competitor_id BIGINT UNSIGNED NOT NULL,
  url_hash CHAR(64) NOT NULL,
  url VARCHAR(1000) NOT NULL DEFAULT '',
  title VARCHAR(500) NOT NULL,
  published_at DATETIME NULL,
  fetched_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_competitor_posts_url (competitor_id, url_hash),
  INDEX idx_competitor_posts_site (site_id),
  CONSTRAINT fk_competitor_posts_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE,
  CONSTRAINT fk_competitor_posts_competitor FOREIGN KEY (competitor_id) REFERENCES competitors(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
