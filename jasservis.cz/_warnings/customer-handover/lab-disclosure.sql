-- Test fixture only, after schema.sql. No route to live customer downloads.
CREATE TABLE demo_proof(
  grant_id TEXT PRIMARY KEY REFERENCES js_grant(grant_id),
  method TEXT NOT NULL CHECK(method IN ('work_order','contract','register_and_identity')),
  evidence_ref TEXT NOT NULL CHECK(length(evidence_ref) BETWEEN 1 AND 48),
  checked_by TEXT NOT NULL REFERENCES js_person(person_id),
  checked_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE TABLE demo_device(
  account_id TEXT PRIMARY KEY REFERENCES js_person(person_id),
  registered_at INTEGER NOT NULL,
  hold INTEGER NOT NULL CHECK(hold IN (0,1))
);
CREATE TABLE demo_ticket(
  token_hash TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL,
  grant_id TEXT NOT NULL REFERENCES js_grant(grant_id),
  expires_at INTEGER NOT NULL
);
CREATE VIEW demo_eligible AS
  SELECT a.grant_id,a.account_id,a.kind,a.completed_on,a.mileage,a.amount_heller,
    s.token_hash,s.expires_at,d.registered_at,d.hold
  FROM js_available a JOIN js_session s ON s.person_id=a.account_id
  JOIN demo_device d USING(account_id)
  JOIN demo_proof p USING(grant_id)
  WHERE a.accepted_at IS NOT NULL AND a.offered_at IS NOT NULL AND p.revoked_at IS NULL
    AND a.cancelled_at IS NULL AND (
      (a.kind='service' AND p.method='work_order') OR
      (a.kind='invoice' AND p.method IN ('contract','register_and_identity')));
-- An intervening hold or registration change also invalidates unused tickets.
CREATE TRIGGER demo_device_change AFTER UPDATE ON demo_device
BEGIN
  DELETE FROM demo_ticket WHERE grant_id IN (SELECT grant_id FROM js_grant WHERE account_id=OLD.account_id);
END;
CREATE TRIGGER demo_device_remove AFTER DELETE ON demo_device
BEGIN
  DELETE FROM demo_ticket WHERE grant_id IN (SELECT grant_id FROM js_grant WHERE account_id=OLD.account_id);
END;
