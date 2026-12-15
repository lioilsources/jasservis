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
  owner TEXT UNIQUE NOT NULL REFERENCES js_person(person_id),
  transfer_id TEXT UNIQUE NOT NULL,
  lease_until INTEGER,
  busy INTEGER NOT NULL DEFAULT 0 CHECK(busy IN (0,1)),
  grant_id TEXT NOT NULL REFERENCES js_grant(grant_id),
  position INTEGER NOT NULL DEFAULT 0,
  expected_hash TEXT NOT NULL CHECK(length(expected_hash)=64),
  expires_at INTEGER NOT NULL
);
-- Survives successful deletion of the last ticket. Superseded as a unit.
CREATE TABLE demo_generation(owner TEXT PRIMARY KEY, transfer_id TEXT NOT NULL);
CREATE TRIGGER demo_first AFTER INSERT ON demo_ticket BEGIN
  INSERT INTO demo_generation VALUES(NEW.owner,NEW.transfer_id)
    ON CONFLICT(owner) DO UPDATE SET transfer_id=excluded.transfer_id;
END;
CREATE TRIGGER demo_restart AFTER UPDATE OF transfer_id ON demo_ticket BEGIN
  UPDATE demo_generation SET transfer_id=NEW.transfer_id WHERE owner=NEW.owner;
END;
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
-- Capture the exact mandate behind each approved financial grant.
CREATE TABLE demo_grant_mandate(
  grant_id TEXT PRIMARY KEY REFERENCES js_grant(grant_id),
  mandate_id TEXT NOT NULL REFERENCES js_mandate(mandate_id)
);
CREATE VIEW demo_authority AS
  SELECT a.*,d.file_hash,d.party_id,x.purpose,x.evidence_ref,x.valid_from,x.valid_until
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
      (a.kind IN ('invoice','credit') AND EXISTS(SELECT 1 FROM demo_grant_mandate b JOIN js_mandate m USING(mandate_id) WHERE b.grant_id=a.grant_id AND m.ended_at IS NULL) AND p.method IN ('contract','register_and_identity')));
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

CREATE TRIGGER demo_bind_mandate AFTER INSERT ON demo_proof
WHEN NEW.method IN ('contract','register_and_identity')
BEGIN
  INSERT INTO demo_grant_mandate
    SELECT a.grant_id,m.mandate_id FROM demo_authority a
    JOIN js_mandate m ON m.workshop_id=a.workshop_id AND m.account_id=a.account_id
      AND m.party_id=a.party_id AND m.ended_at IS NULL
    WHERE a.grant_id=NEW.grant_id AND a.purpose='finance';
END;
CREATE TRIGGER demo_keep_binding BEFORE UPDATE ON demo_grant_mandate
BEGIN SELECT RAISE(ABORT,'fixed mandate'); END;
CREATE TRIGGER demo_no_unbind BEFORE DELETE ON demo_grant_mandate
BEGIN SELECT RAISE(ABORT,'fixed mandate'); END;
CREATE TRIGGER demo_mandate_final BEFORE UPDATE ON js_mandate
WHEN OLD.ended_at IS NOT NULL OR OLD.account_id<>NEW.account_id OR OLD.party_id<>NEW.party_id
  OR OLD.workshop_id<>NEW.workshop_id OR OLD.mandate_id<>NEW.mandate_id
BEGIN SELECT RAISE(ABORT,'fixed mandate'); END;
CREATE TRIGGER demo_keep_mandate BEFORE DELETE ON js_mandate
BEGIN SELECT RAISE(ABORT,'fixed mandate'); END;
CREATE TRIGGER demo_mandate_insert BEFORE INSERT ON js_mandate
WHEN EXISTS(SELECT 1 FROM js_mandate WHERE mandate_id=NEW.mandate_id OR
 (account_id=NEW.account_id AND party_id=NEW.party_id AND workshop_id=NEW.workshop_id
 AND ended_at IS NULL AND NEW.ended_at IS NULL))
BEGIN SELECT RAISE(ABORT,'fixed mandate'); END;
CREATE TRIGGER demo_grant_final BEFORE UPDATE ON js_grant
WHEN OLD.revoked_at IS NOT NULL OR NEW.role_id<>OLD.role_id OR NEW.account_id<>OLD.account_id
 OR NEW.document_id<>OLD.document_id OR OLD.grant_id<>NEW.grant_id
BEGIN SELECT RAISE(ABORT,'fixed grant'); END;
CREATE TRIGGER demo_keep_grant BEFORE DELETE ON js_grant
BEGIN SELECT RAISE(ABORT,'fixed grant'); END;
CREATE TRIGGER demo_no_reuse BEFORE INSERT ON js_grant
WHEN EXISTS(SELECT 1 FROM js_grant WHERE grant_id=NEW.grant_id)
BEGIN SELECT RAISE(ABORT,'fixed grant'); END;
CREATE TABLE demo_mandate_end(
  mandate_id TEXT PRIMARY KEY REFERENCES js_mandate(mandate_id),
  at INTEGER NOT NULL, actor TEXT NOT NULL REFERENCES js_person(person_id)
);
-- The immutable end row doubles as the local outbox. A receipt is separate.
CREATE TABLE demo_ack(
  mandate_id TEXT PRIMARY KEY REFERENCES demo_mandate_end(mandate_id),
  seal TEXT NOT NULL CHECK(length(seal)=64), signature TEXT NOT NULL
);
CREATE VIEW demo_pending_end AS SELECT m.workshop_id,m.party_id,m.mandate_id
  FROM demo_mandate_end e JOIN js_mandate m USING(mandate_id)
  WHERE NOT EXISTS(SELECT 1 FROM demo_ack a WHERE a.mandate_id=e.mandate_id);
CREATE TRIGGER demo_only_end BEFORE UPDATE OF ended_at ON js_mandate
WHEN NOT EXISTS(SELECT 1 FROM demo_mandate_end WHERE mandate_id=OLD.mandate_id AND at=NEW.ended_at)
BEGIN SELECT RAISE(ABORT,'fixed mandate'); END;
CREATE TABLE demo_end_grant(
  mandate_id TEXT NOT NULL REFERENCES demo_mandate_end(mandate_id),
  grant_id TEXT PRIMARY KEY REFERENCES js_grant(grant_id)
);
CREATE TRIGGER demo_end AFTER INSERT ON demo_mandate_end
BEGIN
  UPDATE js_mandate SET ended_at=NEW.at WHERE mandate_id=NEW.mandate_id AND ended_at IS NULL;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'inactive') END;
  -- Include assignments that were created but have not yet been accepted/proved.
  INSERT INTO demo_end_grant SELECT NEW.mandate_id,grant_id FROM js_grant
    WHERE revoked_at IS NULL AND EXISTS(
      SELECT 1 FROM js_document d JOIN js_visit v USING(visit_id)
      JOIN js_mandate m ON m.party_id=d.party_id AND m.workshop_id=v.workshop_id
      WHERE m.mandate_id=NEW.mandate_id AND m.account_id=js_grant.account_id
        AND d.kind IN ('invoice','credit') AND d.document_id=js_grant.document_id);
  UPDATE js_grant SET revoked_by=NEW.actor,revoked_at=NEW.at WHERE grant_id IN
    (SELECT grant_id FROM demo_end_grant WHERE mandate_id=NEW.mandate_id);
  DELETE FROM demo_ticket WHERE grant_id IN (SELECT grant_id FROM demo_end_grant WHERE mandate_id=NEW.mandate_id);
END;
CREATE TRIGGER demo_freeze BEFORE INSERT ON js_grant
WHEN NOT EXISTS(SELECT 1 FROM js_grant WHERE grant_id=NEW.grant_id)
  AND EXISTS(SELECT 1 FROM js_document d JOIN js_visit v USING(visit_id)
  JOIN demo_pending_end x ON x.workshop_id=v.workshop_id AND x.party_id=d.party_id
  WHERE d.document_id=NEW.document_id AND d.kind IN ('invoice','credit'))
BEGIN SELECT RAISE(ABORT,'pending mandate'); END;
CREATE TRIGGER demo_keep_ack BEFORE DELETE ON demo_ack BEGIN SELECT RAISE(ABORT,'fixed receipt'); END;
CREATE TRIGGER demo_fixed_ack BEFORE UPDATE ON demo_ack BEGIN SELECT RAISE(ABORT,'fixed receipt'); END;
CREATE TRIGGER demo_keep_end BEFORE DELETE ON demo_mandate_end
BEGIN SELECT RAISE(ABORT,'fixed revocation'); END;
CREATE TRIGGER demo_fixed_end BEFORE UPDATE ON demo_mandate_end
BEGIN SELECT RAISE(ABORT,'fixed revocation'); END;

-- No initial row. A verified rehearsal must install a fresh epoch first.
CREATE TABLE demo_epoch(singleton INTEGER PRIMARY KEY CHECK(singleton=1), epoch TEXT NOT NULL);
CREATE TRIGGER demo_reset AFTER INSERT ON demo_epoch
BEGIN
  DELETE FROM demo_ticket;
  DELETE FROM js_session;
END;
CREATE TRIGGER demo_rotate AFTER UPDATE ON demo_epoch
BEGIN
  DELETE FROM demo_ticket;
  DELETE FROM js_session;
END;

-- Populated only by the independent verification adapter, never by login lookup.
CREATE TABLE demo_login(token_hash TEXT PRIMARY KEY,epoch TEXT NOT NULL);
CREATE TRIGGER demo_logout AFTER DELETE ON js_session
BEGIN
  DELETE FROM demo_login WHERE token_hash=OLD.token_hash;
  DELETE FROM demo_ticket WHERE session_hash=OLD.token_hash;
END;
CREATE TRIGGER demo_switch AFTER UPDATE OF token_hash ON js_session
BEGIN
  DELETE FROM demo_login WHERE token_hash=OLD.token_hash;
  DELETE FROM demo_ticket WHERE session_hash=OLD.token_hash;
END;

-- No default checkpoint. Installed by the trusted test setup, never on a read.
CREATE TABLE demo_checkpoint(
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), seq INTEGER NOT NULL CHECK(seq>0),
  hash TEXT NOT NULL CHECK(length(hash)=64)
);
CREATE TABLE demo_trip(singleton INTEGER PRIMARY KEY CHECK(singleton=1));
