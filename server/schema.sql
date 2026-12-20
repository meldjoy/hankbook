-- Yarnchive collection database. Safe to run again: every statement is idempotent.
-- Nothing here identifies a person: contributors are random IDs made in their browser,
-- and IP addresses are never stored.

CREATE TABLE IF NOT EXISTS contributions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  received_at     timestamptz NOT NULL DEFAULT now(),
  contributor     uuid NOT NULL,
  app_version     text NOT NULL,
  consent_version text NOT NULL,
  rights          text NOT NULL CHECK (rights IN ('public-domain', 'cc0', 'cc-by')),
  snippet_count   integer NOT NULL,
  has_document    boolean NOT NULL,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  reviewed_at     timestamptz
);
CREATE INDEX IF NOT EXISTS contributions_status ON contributions (status, received_at);

-- One row per correction: only the changed words and a little context
CREATE TABLE IF NOT EXISTS snippets (
  id              bigserial PRIMARY KEY,
  contribution_id uuid NOT NULL REFERENCES contributions (id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('ocr', 'structure', 'reading')),
  data            jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS snippets_contribution ON snippets (contribution_id);

-- A whole open-licensed document (words, boxes and labels; never images), when the person chose to add it
CREATE TABLE IF NOT EXISTS documents (
  contribution_id uuid PRIMARY KEY REFERENCES contributions (id) ON DELETE CASCADE,
  doc             jsonb NOT NULL
);

-- Feedback goes to GitHub as an Issue; only the kind and the Issue link are kept here
CREATE TABLE IF NOT EXISTS feedback (
  id           bigserial PRIMARY KEY,
  received_at  timestamptz NOT NULL DEFAULT now(),
  type         text NOT NULL,
  issue_number integer,
  issue_url    text
);
