ALTER TABLE notification_outbox ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notification_outbox ADD COLUMN last_error TEXT;
ALTER TABLE notification_outbox ADD COLUMN next_attempt_at TEXT;
CREATE INDEX IF NOT EXISTS idx_outbox_delivery ON notification_outbox(status,next_attempt_at,created_at);
