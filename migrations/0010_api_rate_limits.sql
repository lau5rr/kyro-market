CREATE TABLE IF NOT EXISTS rate_limit_buckets (
 bucket_key TEXT PRIMARY KEY,
 window_start INTEGER NOT NULL,
 request_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_window ON rate_limit_buckets(window_start);
