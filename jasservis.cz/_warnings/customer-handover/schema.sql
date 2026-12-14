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

-- Provisioned by the trusted workshop, never from the browser. party_id is
-- an opaque reference to the verified invoice addressee, not a VIN or name.
CREATE TABLE js_vehicle_role (
  role_id TEXT PRIMARY KEY NOT NULL,
  workshop_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL REFERENCES js_vehicle(vehicle_id),
  account_id TEXT NOT NULL REFERENCES js_person(person_id),
  party_id TEXT NOT NULL CHECK(length(trim(party_id))>0),
  role TEXT NOT NULL CHECK(role IN ('owner','payer','driver')),
  valid_from TEXT NOT NULL CHECK(date(valid_from,'+0 days') IS valid_from),
  valid_to TEXT CHECK(valid_to IS NULL OR
    (date(valid_to,'+0 days') IS valid_to AND valid_to>=valid_from)),
  billing INTEGER NOT NULL CHECK(billing IN (0,1) AND (billing=0 OR role<>'driver')),
  service INTEGER NOT NULL CHECK(service IN (0,1)),
  revoked_at INTEGER
);
CREATE INDEX js_roles_by_visit ON js_vehicle_role(workshop_id,vehicle_id,account_id);

-- Independently reconciled source data. The importer is responsible for
-- binding the reviewed original to its globally unique source key.
CREATE TABLE js_source_review (
  source_key TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL REFERENCES js_visit(visit_id),
  kind TEXT NOT NULL CHECK(kind IN ('invoice','service','credit')),
  party_id TEXT,
  issued_on TEXT NOT NULL CHECK(date(issued_on,'+0 days') IS issued_on),
  verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),
  file_hash TEXT CHECK(file_hash IS NULL OR length(file_hash)=64),
  original_source TEXT REFERENCES js_source_review(source_key),
  CHECK(original_source IS NULL OR (kind='credit' AND original_source<>source_key)),
  CHECK(kind='service' OR (party_id IS NOT NULL AND length(trim(party_id))>0))
);
CREATE TABLE js_import_hold (
  workshop_id TEXT NOT NULL,
  visit_id TEXT NOT NULL REFERENCES js_visit(visit_id),
  source_key TEXT NOT NULL,
  label TEXT NOT NULL,
  held_at INTEGER NOT NULL,
  file_hash TEXT NOT NULL,
  held_kind TEXT NOT NULL,
  intended TEXT NOT NULL CHECK(json_valid(intended)),
  PRIMARY KEY(workshop_id,visit_id,source_key)
);
-- A change on the day of service can be recorded with no overlap at all.
-- A trusted transfer date also works when earlier ownership data is missing.
CREATE TABLE js_transfer_day (
  workshop_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL REFERENCES js_vehicle(vehicle_id),
  transfer_on TEXT NOT NULL CHECK(date(transfer_on,'+0 days') IS transfer_on),
  PRIMARY KEY(workshop_id,vehicle_id,transfer_on)
);
CREATE VIEW js_overlap AS
  SELECT v.visit_id,CASE
    WHEN EXISTS(SELECT 1 FROM js_transfer_day t WHERE t.workshop_id=v.workshop_id
      AND t.vehicle_id=v.vehicle_id AND t.transfer_on=v.completed_on) THEN 'reported'
    WHEN count(DISTINCT r.party_id)>1 THEN 'overlap'
    ELSE 'first_day' END AS reason
  FROM js_visit v
  LEFT JOIN js_vehicle_role r ON r.workshop_id=v.workshop_id AND r.vehicle_id=v.vehicle_id
    AND r.role='owner' AND r.revoked_at IS NULL
    AND v.completed_on BETWEEN r.valid_from AND COALESCE(r.valid_to,'9999-12-31')
  GROUP BY v.visit_id
  HAVING reason<>'first_day' OR max(CASE WHEN r.valid_from=v.completed_on AND EXISTS(
    SELECT 1 FROM js_vehicle_role prev WHERE prev.workshop_id=v.workshop_id
      AND prev.vehicle_id=v.vehicle_id AND prev.role='owner' AND prev.party_id<>r.party_id
      AND prev.valid_from<v.completed_on AND prev.valid_to<v.completed_on
    ) THEN 1 ELSE 0 END)=1;

-- Bind approvals to the owners on the service date. A later sale must not
-- invalidate a reviewed, historical invoice for the original party.
CREATE TABLE js_transfer_case (
  case_id TEXT PRIMARY KEY NOT NULL,
  basis TEXT NOT NULL CHECK(json_valid(basis)),
  prepared_at INTEGER NOT NULL,
  prepared_by TEXT NOT NULL REFERENCES js_person(person_id),
  UNIQUE(basis)
);
CREATE TABLE js_transfer_review (
  case_id TEXT PRIMARY KEY NOT NULL REFERENCES js_transfer_case(case_id),
  reviewer TEXT NOT NULL REFERENCES js_person(person_id), checked_at INTEGER NOT NULL
);

CREATE VIEW js_candidate AS
  SELECT src.source_key,src.kind,v.visit_id,v.workshop_id,v.vehicle_id,v.completed_on,
    r.account_id,r.role_id,src.party_id,src.issued_on,src.file_hash,src.original_source,
    r.party_id AS represented_party,v.visit_label
  FROM js_source_review src JOIN js_visit v USING(visit_id)
  JOIN js_vehicle_role r ON r.workshop_id=v.workshop_id AND r.vehicle_id=v.vehicle_id
  JOIN js_person p ON p.person_id=r.account_id AND p.role='customer' AND p.disabled_at IS NULL
  WHERE src.verified=1 AND src.file_hash IS NOT NULL AND r.revoked_at IS NULL
    AND v.completed_on BETWEEN r.valid_from AND COALESCE(r.valid_to,'9999-12-31')
    AND src.issued_on>=v.completed_on
    AND ((src.kind='service' AND r.service=1) OR
      (src.kind IN ('invoice','credit') AND r.billing=1 AND r.role IN ('owner','payer')
        AND src.party_id=r.party_id));

-- One binding for both the back-office screen and every subsequent access.
CREATE VIEW js_transfer_basis AS
  SELECT c.*,o.reason,p.label AS recipient,car.model,car.vin_end,
    json_array(c.source_key,c.role_id,c.account_id,c.represented_party,c.visit_id,
      c.workshop_id,c.vehicle_id,c.visit_label,c.completed_on,c.kind,c.file_hash,
      c.issued_on,c.original_source,r.role,r.valid_from,r.billing,r.service,o.reason,
      (SELECT json_group_array(owner) FROM (
        SELECT json_array(x.role_id,x.account_id,x.party_id,x.valid_from) AS owner
        FROM js_vehicle_role x
        WHERE x.workshop_id=c.workshop_id AND x.vehicle_id=c.vehicle_id
          AND x.role='owner' AND x.revoked_at IS NULL
          AND c.completed_on BETWEEN x.valid_from AND COALESCE(x.valid_to,'9999-12-31')
        ORDER BY x.role_id))) AS basis
  FROM js_candidate c JOIN js_overlap o USING(visit_id)
  JOIN js_vehicle_role r ON r.role_id=c.role_id
  JOIN js_person p ON p.person_id=c.account_id
  JOIN js_vehicle car ON car.vehicle_id=c.vehicle_id;

CREATE VIEW js_checked AS
  SELECT c.* FROM js_candidate c
  WHERE NOT EXISTS(SELECT 1 FROM js_overlap o WHERE o.visit_id=c.visit_id)
    OR EXISTS(SELECT 1 FROM js_transfer_basis b
      JOIN js_transfer_case k USING(basis) JOIN js_transfer_review t USING(case_id)
      WHERE b.source_key=c.source_key AND b.role_id=c.role_id);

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
  source_key TEXT NOT NULL UNIQUE REFERENCES js_source_review(source_key),
  vehicle_at_review TEXT NOT NULL,
  file_hash TEXT NOT NULL CHECK(length(file_hash)=64),
  service_on TEXT NOT NULL,
  issued_on TEXT NOT NULL,
  party_id TEXT,
  object_key TEXT NOT NULL UNIQUE,
  verified_at INTEGER NOT NULL,
  withdrawn_at INTEGER
);

-- One staff action may offer multiple documents. A retry of that action
-- is independent of the source keys and each recipient's later acceptance.
CREATE TABLE js_delivery (
  request_key TEXT PRIMARY KEY NOT NULL,
  workshop_id TEXT NOT NULL,
  staff_id TEXT NOT NULL REFERENCES js_person(person_id),
  visit_id TEXT NOT NULL REFERENCES js_visit(visit_id),
  account_id TEXT NOT NULL REFERENCES js_person(person_id),
  selection TEXT NOT NULL CHECK(json_valid(selection) AND json_array_length(selection) BETWEEN 1 AND 20),
  created_at INTEGER NOT NULL
);
CREATE TABLE js_notice (
  request_key TEXT PRIMARY KEY NOT NULL REFERENCES js_delivery(request_key),
  contact_ref TEXT,
  message_id TEXT UNIQUE,
  state TEXT NOT NULL DEFAULT 'off' CHECK(state IN ('off','queued','submitted','confirmed','failed','unknown','cancelled'))
);

-- Trusted back office grants access separately for each file.
-- A grant is immutable except for the one-way transitions below.
CREATE TABLE js_grant (
  grant_id TEXT PRIMARY KEY NOT NULL,
  document_id TEXT NOT NULL REFERENCES js_document(document_id),
  account_id TEXT NOT NULL REFERENCES js_person(person_id),
  role_id TEXT NOT NULL REFERENCES js_vehicle_role(role_id),
  invoice_grant TEXT REFERENCES js_grant(grant_id),
  approved_by TEXT NOT NULL REFERENCES js_person(person_id),
  approved_at INTEGER NOT NULL,
  delivery_key TEXT REFERENCES js_delivery(request_key),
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
CREATE INDEX js_delivery_grants ON js_grant(delivery_key);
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

-- Credit notes follow a particular accepted invoice grant. Re-granting the
-- original later must not resurrect access to the correction automatically.
CREATE VIEW js_invoice_recipient AS
  SELECT d.source_key,g.grant_id,d.label,d.issued_on,d.visit_id,g.account_id,d.party_id
  FROM js_document d JOIN js_grant g USING(document_id)
  JOIN js_checked c ON c.source_key=d.source_key AND c.kind='invoice'
    AND c.visit_id=d.visit_id AND c.vehicle_id=d.vehicle_at_review
    AND c.completed_on=d.service_on AND c.issued_on=d.issued_on AND c.file_hash=d.file_hash
    AND c.party_id=d.party_id AND c.account_id=g.account_id AND c.role_id=g.role_id
  WHERE d.kind='invoice' AND d.withdrawn_at IS NULL
    AND g.revoked_at IS NULL AND g.accepted_at IS NOT NULL;

CREATE VIEW js_eligible AS
  SELECT c.*,i.grant_id AS invoice_grant,i.label AS invoice_label
  FROM js_checked c LEFT JOIN js_invoice_recipient i ON c.kind='credit'
    AND i.source_key=c.original_source AND i.account_id=c.account_id AND i.party_id=c.party_id
    AND i.visit_id=c.visit_id AND i.issued_on<=c.issued_on
  WHERE c.kind<>'credit' OR i.grant_id IS NOT NULL;

-- Only this view is used to discover, offer, accept and open files.
CREATE VIEW js_available AS
  SELECT g.grant_id, g.account_id, g.offered_at, g.accepted_at,
         g.invoice_grant,e.invoice_label,person.label AS sender,n.state AS notice,
         d.label, d.amount_heller, v.visit_label, v.mileage, p.label AS recipient,
         car.model, car.vin_end,
         d.document_id, d.kind, d.object_key, v.workshop_id,
         v.visit_id, v.vehicle_id, v.completed_on, v.cancelled_at
  FROM js_grant g
  JOIN js_document d ON d.document_id = g.document_id
  JOIN js_visit v ON v.visit_id = d.visit_id
  JOIN js_eligible e ON e.source_key=d.source_key AND e.visit_id=d.visit_id AND e.kind=d.kind
    AND e.account_id=g.account_id AND e.role_id=g.role_id AND e.vehicle_id=d.vehicle_at_review
    AND e.completed_on=d.service_on AND e.issued_on=d.issued_on AND e.party_id IS d.party_id AND e.file_hash=d.file_hash
    AND e.invoice_grant IS g.invoice_grant
  LEFT JOIN js_person person ON person.person_id=g.offered_by
  LEFT JOIN js_notice n ON n.request_key=g.delivery_key
  JOIN js_vehicle car ON car.vehicle_id = v.vehicle_id
  JOIN js_person p ON p.person_id = g.account_id AND p.role = 'customer' AND p.disabled_at IS NULL
  WHERE g.revoked_at IS NULL AND d.withdrawn_at IS NULL
    AND v.completed_on IS NOT NULL;

-- A transfer can be reported after import. Keep the affected record visible
-- to the workshop even while the affected customer grant is inaccessible.
CREATE VIEW js_office_checks AS
  SELECT h.workshop_id,h.visit_id,v.visit_label,h.label,h.held_at,h.source_key,
    (SELECT reason FROM js_overlap o WHERE o.visit_id=h.visit_id) AS overlap,
    (SELECT kind FROM js_source_review WHERE source_key=h.source_key AND visit_id=h.visit_id) AS kind,
    0 AS recheck
  FROM js_import_hold h JOIN js_visit v USING(visit_id,workshop_id)
  UNION ALL
  SELECT v.workshop_id,v.visit_id,v.visit_label,d.label,d.verified_at,d.source_key,o.reason,d.kind,1
  FROM js_document d JOIN js_visit v USING(visit_id) JOIN js_overlap o USING(visit_id)
  WHERE d.withdrawn_at IS NULL AND v.vehicle_id=d.vehicle_at_review AND v.cancelled_at IS NULL
    AND EXISTS(SELECT 1 FROM js_grant g JOIN js_person p ON p.person_id=g.approved_by
      WHERE g.document_id=d.document_id AND g.revoked_at IS NULL AND p.workshop_id=v.workshop_id
        AND NOT EXISTS(SELECT 1 FROM js_available a WHERE a.grant_id=g.grant_id));

-- Only independent, pre-import evidence can be confirmed on the staff page.
-- Previously released grants and incomplete object writes need separate review.
CREATE VIEW js_review_queue AS
  SELECT b.*,k.case_id,h.label,h.held_at,t.checked_at
  FROM js_transfer_basis b JOIN js_transfer_case k USING(basis)
  JOIN js_import_hold h USING(workshop_id,visit_id,source_key,file_hash)
  JOIN js_visit v ON v.visit_id=b.visit_id
  LEFT JOIN js_transfer_review t USING(case_id)
  WHERE v.cancelled_at IS NULL AND h.held_kind=b.kind
    AND b.account_id IN (SELECT value FROM json_each(h.intended))
    AND NOT EXISTS(SELECT 1 FROM js_document d WHERE d.source_key=b.source_key)
    AND NOT EXISTS(SELECT 1 FROM js_import_pending i WHERE i.source_key=b.source_key);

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
  card_blocked_at INTEGER,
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

CREATE TRIGGER js_apply_delivery AFTER INSERT ON js_delivery
BEGIN
  UPDATE js_grant SET offered_at=NEW.created_at,offered_by=NEW.staff_id,delivery_key=NEW.request_key
    WHERE grant_id IN (SELECT value FROM json_each(NEW.selection))
      AND account_id=NEW.account_id AND revoked_at IS NULL AND offered_at IS NULL;
  SELECT CASE WHEN changes()<>json_array_length(NEW.selection) THEN RAISE(ABORT,'invalid offer') END;
  INSERT INTO js_notice(request_key) VALUES (NEW.request_key);
END;

-- The application appends events. A privileged database operator is a separate
-- trust boundary. No contact details, filenames, tokens or access proofs.
CREATE TABLE js_event (
  event_id INTEGER PRIMARY KEY,
  happened_at INTEGER NOT NULL,
  actor_id TEXT REFERENCES js_person(person_id),
  action TEXT NOT NULL CHECK(action IN ('offered','accepted','revoked','withdrawn',
    'pdf_inline_authorized','pdf_download_authorized','card_blocked','transfer_checked')),
  target_id TEXT NOT NULL
);
CREATE TRIGGER js_event_offered AFTER UPDATE OF offered_at ON js_grant
WHEN OLD.offered_at IS NULL AND NEW.offered_at IS NOT NULL
BEGIN
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.offered_at,NEW.offered_by,'offered',NEW.grant_id);
END;
CREATE TRIGGER js_event_accepted AFTER UPDATE OF accepted_at ON js_grant
WHEN OLD.accepted_at IS NULL AND NEW.accepted_at IS NOT NULL
BEGIN
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.accepted_at,NEW.account_id,'accepted',NEW.grant_id);
END;
CREATE TRIGGER js_event_revoked AFTER UPDATE OF revoked_at ON js_grant
WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
BEGIN
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.revoked_at,NEW.revoked_by,CASE WHEN NEW.accepted_at IS NULL THEN 'withdrawn' ELSE 'revoked' END,NEW.grant_id);
  UPDATE js_notice SET state='cancelled' WHERE request_key=NEW.delivery_key AND state IN ('queued','failed');
END;

CREATE TRIGGER js_event_card_blocked AFTER UPDATE OF card_blocked_at ON js_activation
WHEN OLD.card_blocked_at IS NULL AND NEW.card_blocked_at IS NOT NULL
BEGIN
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.card_blocked_at,NULL,'card_blocked',NEW.account_id);
END;

CREATE TRIGGER js_event_transfer AFTER INSERT ON js_transfer_review
BEGIN
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.checked_at,NEW.reviewer,'transfer_checked',NEW.case_id);
END;
