-- Draft only. Empty database, no deployment, no customer records.
-- Upstream must verify the workshop, completed visit, recipients and PDF content.
-- Dates use Prague calendar days. Event times are UTC milliseconds.
-- Accounts come from a trusted registration service. A driver and the invoice
-- recipient can be different accounts, even for the same visit.
CREATE TABLE js_person (
  person_id TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 120),
  role TEXT NOT NULL CHECK (role IN ('staff','customer')),
  workshop_id TEXT,
  disabled_at INTEGER,
  CHECK ((role = 'staff') = (workshop_id IS NOT NULL))
);
CREATE TABLE js_session (
  person_id TEXT PRIMARY KEY NOT NULL REFERENCES js_person(person_id),
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash) = 64),
  verified_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK(expires_at > verified_at AND expires_at <= verified_at + 2592000000)
);
CREATE TABLE js_vehicle (
  vehicle_id TEXT PRIMARY KEY NOT NULL,
  model TEXT NOT NULL,
  vin_end TEXT NOT NULL CHECK(length(vin_end) = 6)
);
CREATE TABLE js_visit (
  visit_id TEXT PRIMARY KEY NOT NULL,
  workshop_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL REFERENCES js_vehicle(vehicle_id),
  visit_label TEXT NOT NULL,
  mileage INTEGER CHECK(mileage >= 0),
  completed_on TEXT,
  cancelled_at INTEGER,
  CHECK (completed_on IS NULL OR
    (length(completed_on) = 10 AND date(completed_on, '+0 days') IS NOT NULL
      AND date(completed_on, '+0 days') = completed_on))
);

-- Reserve the immutable source key before sending bytes to private storage.
-- If an upload is interrupted the stored object key allows reconciliation.
CREATE TABLE js_import_pending (
  source_key TEXT PRIMARY KEY NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  started_at INTEGER NOT NULL
);

-- A visit may have several invoices. Later DSP is a new document.
-- Number and VIN are not credentials or document identifiers.
CREATE TABLE js_document (
  document_id TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL REFERENCES js_visit(visit_id),
  kind TEXT NOT NULL CHECK (kind IN ('invoice','service','credit')),
  label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 120),
  amount_heller INTEGER,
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
  account_id TEXT NOT NULL REFERENCES js_person(person_id),
  approved_by TEXT NOT NULL REFERENCES js_person(person_id),
  approved_at INTEGER NOT NULL,
  offered_by TEXT REFERENCES js_person(person_id),
  offered_at INTEGER,
  accepted_at INTEGER,
  revoked_at INTEGER,
  revoked_by TEXT REFERENCES js_person(person_id),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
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
  account_id TEXT NOT NULL REFERENCES js_person(person_id),
  visit_id TEXT NOT NULL REFERENCES js_visit(visit_id),
  approved_at INTEGER NOT NULL,
  approved_by TEXT NOT NULL REFERENCES js_person(person_id),
  ended_at INTEGER,
  ended_on TEXT,
  ended_by TEXT REFERENCES js_person(person_id),
  CHECK ((ended_at IS NULL) = (ended_by IS NULL)),
  CHECK ((ended_at IS NULL) = (ended_on IS NULL)),
  PRIMARY KEY (account_id, visit_id)
);
CREATE INDEX js_vehicle_visits ON js_visit(vehicle_id, completed_on);

-- Only this view is used to discover, offer, accept and open files.
CREATE VIEW js_available AS
  SELECT g.grant_id, g.account_id, g.offered_at, g.accepted_at,
         d.label, d.amount_heller, v.visit_label, v.mileage, p.label AS recipient,
         car.model, car.vin_end,
         d.document_id, d.kind, d.object_key, v.workshop_id,
         v.visit_id, v.vehicle_id, v.completed_on, v.cancelled_at
  FROM js_grant g
  JOIN js_document d ON d.document_id = g.document_id
  JOIN js_visit v ON v.visit_id = d.visit_id
  JOIN js_vehicle car ON car.vehicle_id = v.vehicle_id
  JOIN js_person p ON p.person_id = g.account_id AND p.role = 'customer' AND p.disabled_at IS NULL
  WHERE g.revoked_at IS NULL AND d.withdrawn_at IS NULL
    AND v.completed_on IS NOT NULL;

-- Provision the verified (opaque) SMS destination out of band. On a contact
-- change the old credentials and any login must be invalidated first.
CREATE TABLE js_activation (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES js_person(person_id),
  workshop_id TEXT NOT NULL,
  contact_ref TEXT NOT NULL CHECK(length(trim(contact_ref)) > 0),
  card_hash TEXT UNIQUE,
  card_attempts INTEGER NOT NULL DEFAULT 0 CHECK(card_attempts BETWEEN 0 AND 5),
  issued_by TEXT REFERENCES js_person(person_id),
  card_until INTEGER,
  renew_hash TEXT UNIQUE,
  renew_until INTEGER,
  challenge_hash TEXT UNIQUE,
  challenge_kind TEXT CHECK(challenge_kind IN ('card','renew')),
  otp_hash TEXT,
  otp_until INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  next_sms INTEGER NOT NULL DEFAULT 0,
  window_until INTEGER NOT NULL DEFAULT 0,
  sends INTEGER NOT NULL DEFAULT 0 CHECK(sends BETWEEN 0 AND 4),
  activated_at INTEGER
);
CREATE TRIGGER js_reset_activation AFTER UPDATE OF contact_ref,workshop_id ON js_activation
WHEN OLD.contact_ref <> NEW.contact_ref OR OLD.workshop_id <> NEW.workshop_id
BEGIN
  DELETE FROM js_session WHERE person_id = NEW.account_id;
  UPDATE js_activation SET card_hash=NULL, renew_hash=NULL, challenge_hash=NULL, challenge_kind=NULL, otp_hash=NULL
    WHERE account_id=NEW.account_id;
END;

-- A verified end of use may precede the first voice credit. Keep a cutoff
-- even when there is no existing voice row to close.
CREATE TABLE js_voice_cutoff (
  account_id TEXT NOT NULL REFERENCES js_person(person_id),
  vehicle_id TEXT NOT NULL REFERENCES js_vehicle(vehicle_id),
  workshop_id TEXT NOT NULL,
  ended_on TEXT NOT NULL,
  ended_at INTEGER NOT NULL,
  ended_by TEXT NOT NULL REFERENCES js_person(person_id),
  PRIMARY KEY(account_id,vehicle_id,workshop_id)
);

-- Role/workshop changes and administrative suspension invalidate the old
-- session even if the original settings are restored immediately afterwards.
CREATE TRIGGER js_reset_person AFTER UPDATE OF disabled_at,role,workshop_id ON js_person
WHEN NEW.disabled_at IS NOT NULL OR OLD.role IS NOT NEW.role
  OR OLD.workshop_id IS NOT NEW.workshop_id
BEGIN
  DELETE FROM js_session WHERE person_id=NEW.person_id;
  UPDATE js_activation SET card_hash=NULL, renew_hash=NULL, challenge_hash=NULL,
    challenge_kind=NULL, otp_hash=NULL WHERE account_id=NEW.person_id;
END;

-- Only post-acceptance removals. Each row terminates exactly one grant in the
-- same SQL statement and preserves the workshop's record of who acted and why.
CREATE TABLE js_revocation (
  grant_id TEXT PRIMARY KEY NOT NULL REFERENCES js_grant(grant_id),
  account_id TEXT NOT NULL REFERENCES js_person(person_id),
  document_id TEXT NOT NULL REFERENCES js_document(document_id),
  workshop_id TEXT NOT NULL,
  staff_id TEXT NOT NULL REFERENCES js_person(person_id),
  reason TEXT NOT NULL CHECK(reason IN ('recipient','document','vehicle')),
  revoked_at INTEGER NOT NULL
);
CREATE TRIGGER js_apply_revocation AFTER INSERT ON js_revocation
BEGIN
  UPDATE js_grant SET revoked_by=NEW.staff_id, revoked_at=NEW.revoked_at
    WHERE grant_id=NEW.grant_id AND account_id=NEW.account_id
      AND document_id=NEW.document_id AND accepted_at IS NOT NULL AND revoked_at IS NULL;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'invalid revocation') END;
END;
