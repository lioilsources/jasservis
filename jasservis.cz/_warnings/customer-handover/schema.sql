-- Draft only. Empty database, no deployment, no customer records.
-- Upstream must verify the workshop, completed visit, recipients and PDF content.
-- Dates use Prague calendar days. Event times are UTC milliseconds.
CREATE TABLE js_visit (
  visit_id TEXT PRIMARY KEY NOT NULL,
  workshop_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  completed_on TEXT,
  cancelled_at INTEGER,
  CHECK (completed_on IS NULL OR
    (length(completed_on) = 10 AND date(completed_on, '+0 days') IS NOT NULL
      AND date(completed_on, '+0 days') = completed_on))
);

-- A visit may have several invoices. Later DSP is a new document.
-- Number and VIN are not credentials or document identifiers.
CREATE TABLE js_document (
  document_id TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL REFERENCES js_visit(visit_id),
  kind TEXT NOT NULL CHECK (kind IN ('invoice','service','credit')),
  source_key TEXT NOT NULL UNIQUE,
  object_key TEXT NOT NULL UNIQUE,
  verified_at INTEGER NOT NULL,
  withdrawn_at INTEGER
);

-- Trusted back office grants access separately for each file.
-- A grant is immutable except for the one-way transitions below.
CREATE TABLE js_grant (
  grant_id TEXT PRIMARY KEY NOT NULL,
  document_id TEXT NOT NULL REFERENCES js_document(document_id),
  account_id TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at INTEGER NOT NULL,
  offered_by TEXT,
  offered_at INTEGER,
  accepted_at INTEGER,
  revoked_at INTEGER,
  CHECK ((offered_by IS NULL) = (offered_at IS NULL)),
  CHECK (offered_at IS NULL OR offered_at >= approved_at),
  CHECK (accepted_at IS NULL OR (offered_at IS NOT NULL AND accepted_at >= offered_at))
);
CREATE UNIQUE INDEX js_one_current_grant
  ON js_grant(document_id, account_id) WHERE revoked_at IS NULL;
CREATE INDEX js_inbox ON js_grant(account_id, accepted_at, offered_at);

-- An account gets voice credit only for visits explicitly attributed to it.
-- Selling the vehicle can end voice without affecting the original invoice grant.
CREATE TABLE js_voice_visit (
  account_id TEXT NOT NULL,
  visit_id TEXT NOT NULL REFERENCES js_visit(visit_id),
  ended_at INTEGER,
  PRIMARY KEY (account_id, visit_id)
);
CREATE INDEX js_vehicle_visits ON js_visit(vehicle_id, completed_on);

-- Only this view is used to discover, offer, accept and open files.
CREATE VIEW js_available AS
  SELECT g.grant_id, g.account_id, g.offered_at, g.accepted_at,
         d.document_id, d.kind, d.object_key, v.workshop_id,
         v.visit_id, v.vehicle_id, v.completed_on, v.cancelled_at
  FROM js_grant g
  JOIN js_document d ON d.document_id = g.document_id
  JOIN js_visit v ON v.visit_id = d.visit_id
  WHERE g.revoked_at IS NULL AND d.withdrawn_at IS NULL
    AND v.completed_on IS NOT NULL;
