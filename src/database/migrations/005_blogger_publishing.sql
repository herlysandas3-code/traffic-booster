-- Traffic Booster Phase 5 schema: manual, checked publishing to Blogger.
-- A post is only sent to Blogger after a human approves the draft and clicks
-- Publish. Automatic publishing stays off.

ALTER TABLE articles
  ADD COLUMN labels JSON NULL,
  ADD COLUMN publish_status VARCHAR(20) NOT NULL DEFAULT 'not_published',
  ADD COLUMN publish_error VARCHAR(500) NULL,
  ADD COLUMN checks_override TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN publish_requested_at DATETIME NULL,
  ADD COLUMN publish_requested_by BIGINT UNSIGNED NULL,
  ADD COLUMN publish_attempts INT UNSIGNED NOT NULL DEFAULT 0,
  ADD INDEX idx_articles_publish_status (publish_status);

-- One row per publish attempt, kept after a draft is removed locally.
CREATE TABLE IF NOT EXISTS publish_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  article_id BIGINT UNSIGNED NULL,
  job_id BIGINT UNSIGNED NULL,
  action VARCHAR(30) NOT NULL DEFAULT 'publish',
  result VARCHAR(20) NOT NULL,
  message VARCHAR(500) NULL,
  blogger_post_id VARCHAR(100) NULL,
  blogger_url TEXT NULL,
  override_checks TINYINT(1) NOT NULL DEFAULT 0,
  override_reason VARCHAR(500) NULL,
  requested_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_publish_log_site (site_id),
  INDEX idx_publish_log_article (article_id),
  CONSTRAINT fk_publish_log_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
