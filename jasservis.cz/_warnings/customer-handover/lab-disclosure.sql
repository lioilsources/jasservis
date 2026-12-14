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
  position INTEGER NOT NULL DEFAULT 0,
  expected_hash TEXT NOT NULL CHECK(length(expected_hash)=64),
  expires_at INTEGER NOT NULL
);
-- Trusted workshop input. One explicit purpose per role and work order.
CREATE TABLE demo_scope(
  role_id TEXT NOT NULL REFERENCES js_vehicle_role(role_id),
  visit_id TEXT NOT NULL REFERENCES js_visit(visit_id),
  party TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('owner','operator','driver','finance')),
  evidence_ref TEXT NOT NULL,
  valid_from INTEGER NOT NULL, valid_until INTEGER NOT NULL CHECK(valid_until>valid_from),
  PRIMARY KEY(role_id,visit_id,purpose)
);
CREATE VIEW demo_authority AS
  SELECT a.*,d.file_hash,x.purpose,x.evidence_ref,x.valid_from,x.valid_until
  FROM js_available a JOIN js_document d USING(document_id)
  JOIN js_grant g USING(grant_id)
  JOIN js_vehicle_role r ON r.role_id=g.role_id
  JOIN demo_scope x ON x.role_id=r.role_id AND x.visit_id=a.visit_id AND x.party=r.party_id
  WHERE (a.kind='service' AND (
      (x.purpose='driver' AND r.role='driver') OR
      (x.purpose IN ('owner','operator') AND r.role<>'driver')))
    OR (a.kind IN ('invoice','credit') AND x.purpose='finance' AND d.party_id=x.party
      AND EXISTS(SELECT 1 FROM js_mandate m WHERE m.workshop_id=a.workshop_id
        AND m.account_id=a.account_id AND m.party_id=x.party AND m.ended_at IS NULL));
CREATE VIEW demo_eligible AS
  SELECT a.grant_id,a.account_id,a.kind,a.completed_on,a.mileage,a.amount_heller,
    s.token_hash,min(s.expires_at,a.valid_until) expires_at,d.registered_at,d.hold,
    a.object_key,a.file_hash,a.valid_from
  FROM demo_authority a JOIN js_session s ON s.person_id=a.account_id
  JOIN demo_device d USING(account_id)
  JOIN demo_proof p ON p.grant_id=a.grant_id AND p.evidence_ref=a.evidence_ref
  WHERE a.accepted_at IS NOT NULL AND a.offered_at IS NOT NULL AND p.revoked_at IS NULL
    AND a.cancelled_at IS NULL AND (
      (a.kind='service' AND ((a.purpose='driver' AND p.method='work_order') OR
        (a.purpose IN ('owner','operator') AND p.method='contract'))) OR
      (a.kind IN ('invoice','credit') AND p.method IN ('contract','register_and_identity')));
-- An intervening hold or registration change also invalidates unused tickets.
CREATE TRIGGER demo_device_change AFTER UPDATE ON demo_device
BEGIN
  DELETE FROM demo_ticket WHERE grant_id IN (SELECT grant_id FROM js_grant WHERE account_id=OLD.account_id);
END;
CREATE TRIGGER demo_device_remove AFTER DELETE ON demo_device
BEGIN
  DELETE FROM demo_ticket WHERE grant_id IN (SELECT grant_id FROM js_grant WHERE account_id=OLD.account_id);
END;

-- Generated from the same reviewed bytes as js_document.file_hash.
CREATE TABLE demo_part(
  file_hash TEXT NOT NULL, position INTEGER NOT NULL CHECK(position>=0 AND position%65536=0),
  total INTEGER NOT NULL CHECK(total>position),
  part_hash TEXT NOT NULL CHECK(length(part_hash)=64),
  PRIMARY KEY(file_hash,position)
);
