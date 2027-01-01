-- Traffic Booster Phase 4 schema: AI content drafts and daily AI cost tracking.
-- Drafts are local only. Nothing in this schema publishes to Blogger.

ALTER TABLE articles
  ADD COLUMN opportunity_id BIGINT UNSIGNED NULL,
  ADD COLUMN keyword VARCHAR(500) NULL,
  ADD COLUMN intent VARCHAR(30) NULL,
  ADD COLUMN cluster VARCHAR(255) NULL,
  ADD COLUMN ai_model VARCHAR(120) NULL,
  ADD COLUMN word_count INT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN checks JSON NULL,
  ADD COLUMN generation_cost_usd DECIMAL(10,6) NOT NULL DEFAULT 0,
  ADD COLUMN source VARCHAR(30) NOT NULL DEFAULT 'ai',
  ADD INDEX idx_articles_opportunity (opportunity_id);

-- One row per AI provider call. Used for the daily USD budget limit and audit.
CREATE TABLE IF NOT EXISTS ai_usage (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  job_id BIGINT UNSIGNED NULL,
  article_id BIGINT UNSIGNED NULL,
  opportunity_id BIGINT UNSIGNED NULL,
  provider VARCHAR(60) NOT NULL DEFAULT 'openai-compatible',
  model VARCHAR(120) NOT NULL,
  purpose VARCHAR(40) NOT NULL DEFAULT 'article_draft',
  input_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  output_tokens INT UNSIGNED NOT NULL DEFAULT 0,
  cost_usd DECIMAL(10,6) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'completed',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ai_usage_created (created_at),
  INDEX idx_ai_usage_site (site_id),
  CONSTRAINT fk_ai_usage_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
