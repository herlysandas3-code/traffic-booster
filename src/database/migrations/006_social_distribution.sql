-- Traffic Booster Phase 6: manual social distribution

CREATE TABLE IF NOT EXISTS social_shares (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  site_id BIGINT UNSIGNED NOT NULL,
  blogger_post_id VARCHAR(100) NOT NULL,
  post_title VARCHAR(500) NOT NULL,
  post_url TEXT NOT NULL,
  channel VARCHAR(30) NOT NULL,
  message VARCHAR(1000) NOT NULL,
  note VARCHAR(200),
  status VARCHAR(20) NOT NULL DEFAULT 'queued',
  external_post_id VARCHAR(255),
  external_url TEXT,
  error_message VARCHAR(500),
  attempts INT NOT NULL DEFAULT 0,
  requested_by BIGINT UNSIGNED,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  shared_at DATETIME,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_social_post_channel (site_id, blogger_post_id, channel),
  INDEX idx_social_status (status, requested_at),
  INDEX idx_social_shared (site_id, channel, shared_at),
  CONSTRAINT fk_social_site FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
