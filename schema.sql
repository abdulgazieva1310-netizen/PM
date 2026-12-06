CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  notification_preference TEXT NOT NULL DEFAULT 'both' CHECK (notification_preference IN ('email', 'in_app', 'both'))
);

CREATE TABLE IF NOT EXISTS students (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feedback (
  id SERIAL PRIMARY KEY,
  topic TEXT NOT NULL,
  text TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sentiment TEXT CHECK (sentiment IN ('Positive', 'Negative', 'Neutral')),
  language TEXT CHECK (language IN ('Kazakh', 'Russian', 'English', 'Other', 'Unknown')),
  intensity INTEGER CHECK (intensity BETWEEN 1 AND 10),
  analysis_error TEXT,
  ai_detected_topic TEXT,
  summary TEXT
);
ALTER TABLE feedback ADD COLUMN IF NOT EXISTS student_id INTEGER REFERENCES students(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS feedback_submitted_at_idx ON feedback (submitted_at);
CREATE INDEX IF NOT EXISTS feedback_student_submitted_idx ON feedback (student_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topics (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);
CREATE UNIQUE INDEX IF NOT EXISTS topics_name_lower_unique ON topics (LOWER(name));

CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  expires BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'warning',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  alert_key TEXT,
  UNIQUE (type, message)
);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS alert_key TEXT;
CREATE INDEX IF NOT EXISTS notifications_created_at_idx ON notifications (created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS notifications_alert_key_unique ON notifications (alert_key) WHERE alert_key IS NOT NULL;
