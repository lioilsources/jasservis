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
-- One trusted fiscal document may be re-exported, never silently re-keyed.
CREATE TABLE js_fiscal_identity (
  source_key TEXT PRIMARY KEY NOT NULL REFERENCES js_source_review(source_key),
  workshop_id TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('invoice','credit')),
  fiscal_key TEXT NOT NULL CHECK(length(fiscal_key)=64 AND fiscal_key NOT GLOB '*[^0-9a-f]*'),
  UNIQUE(workshop_id,fiscal_key)
);
CREATE TRIGGER js_fiscal_fixed BEFORE UPDATE ON js_fiscal_identity BEGIN SELECT RAISE(ABORT,'fixed'); END;
CREATE TRIGGER js_fiscal_kept BEFORE DELETE ON js_fiscal_identity BEGIN SELECT RAISE(ABORT,'fixed'); END;
CREATE TRIGGER js_fiscal_no_replace BEFORE INSERT ON js_fiscal_identity
WHEN EXISTS(SELECT 1 FROM js_fiscal_identity i
  WHERE (i.source_key=NEW.source_key OR (i.workshop_id=NEW.workshop_id AND i.fiscal_key=NEW.fiscal_key))
  AND (i.source_key<>NEW.source_key OR i.workshop_id<>NEW.workshop_id OR i.kind<>NEW.kind OR i.fiscal_key<>NEW.fiscal_key))
BEGIN SELECT RAISE(IGNORE); END;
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
-- First workshop visit requires an explicit intake decision. Unknown is a hold.
CREATE TABLE js_arrival (
  visit_id TEXT PRIMARY KEY REFERENCES js_visit(visit_id),
  decision TEXT CHECK(decision IN ('known','recent','uncertain')),
  acquired_on TEXT CHECK(acquired_on IS NULL OR
    (decision='recent' AND date(acquired_on,'+0 days') IS acquired_on)),
  recorded_by TEXT REFERENCES js_person(person_id),recorded_at INTEGER
);
CREATE TRIGGER js_first_visit AFTER INSERT ON js_visit
WHEN NOT EXISTS(SELECT 1 FROM js_visit WHERE vehicle_id=NEW.vehicle_id
  AND workshop_id=NEW.workshop_id AND visit_id<>NEW.visit_id AND cancelled_at IS NULL)
BEGIN
  INSERT INTO js_arrival(visit_id) VALUES(NEW.visit_id);
END;

-- A company identity and its current financial representatives are provisioned
-- by the trusted office. A historical vehicle role cannot extend a mandate.
CREATE TABLE js_company (
  workshop_id TEXT NOT NULL,party_id TEXT NOT NULL,PRIMARY KEY(workshop_id,party_id)
);
CREATE TABLE js_mandate (
  mandate_id TEXT PRIMARY KEY NOT NULL,
  workshop_id TEXT NOT NULL,party_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES js_person(person_id),
  ended_at INTEGER, FOREIGN KEY(workshop_id,party_id) REFERENCES js_company
);
CREATE UNIQUE INDEX js_current_mandate ON js_mandate(workshop_id,party_id,account_id) WHERE ended_at IS NULL;
CREATE TABLE js_credit_delegate (
  credit_key TEXT NOT NULL REFERENCES js_source_review(source_key),
  credit_hash TEXT NOT NULL,
  invoice_grant TEXT NOT NULL REFERENCES js_grant(grant_id),
  role_id TEXT NOT NULL REFERENCES js_vehicle_role(role_id),
  mandate_id TEXT NOT NULL REFERENCES js_mandate(mandate_id),
  PRIMARY KEY(credit_key,role_id)
);
CREATE TABLE js_file_stop (
  stop_id TEXT PRIMARY KEY NOT NULL,
  workshop_id TEXT NOT NULL,account_id TEXT NOT NULL REFERENCES js_person(person_id),
  file_hash TEXT NOT NULL CHECK(length(file_hash)=64),source_key TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('recipient','document','vehicle','incomplete')),
  note TEXT NOT NULL CHECK(length(trim(note)) BETWEEN 3 AND 240),
  staff_id TEXT NOT NULL REFERENCES js_person(person_id),closed_at INTEGER NOT NULL,
  fiscal_key TEXT CHECK(fiscal_key IS NULL OR length(fiscal_key)=64),
  UNIQUE(workshop_id,account_id,file_hash)
);
-- Include a matching source even if the restored importer uses a new local ID.
CREATE VIEW js_stop_scope AS
  SELECT workshop_id,account_id,file_hash,source_key,closed_at FROM js_file_stop
  UNION ALL
  SELECT x.workshop_id,x.account_id,x.file_hash,i.source_key,x.closed_at FROM js_file_stop x
  JOIN js_fiscal_identity i USING(workshop_id,fiscal_key) WHERE x.source_key<>i.source_key;
CREATE TRIGGER js_stop_fixed BEFORE UPDATE ON js_file_stop BEGIN SELECT RAISE(ABORT,'closed'); END;
CREATE TRIGGER js_stop_kept BEFORE DELETE ON js_file_stop BEGIN SELECT RAISE(ABORT,'closed'); END;

-- A change on the day of service can be recorded with no overlap at all.
-- A trusted transfer date also works when earlier ownership data is missing.
CREATE TABLE js_transfer_day (
  workshop_id TEXT NOT NULL,
  vehicle_id TEXT NOT NULL REFERENCES js_vehicle(vehicle_id),
  transfer_on TEXT NOT NULL CHECK(date(transfer_on,'+0 days') IS transfer_on),
  PRIMARY KEY(workshop_id,vehicle_id,transfer_on)
);
-- Append-only restrictions in the preview. A challenge does not rewrite
-- the original intake. Approval records an uncertain intake, never an owner.
CREATE TABLE js_safety_hold (
  stop_id TEXT PRIMARY KEY NOT NULL,
  rule TEXT NOT NULL CHECK(rule IN ('lost','intake')),
  target TEXT NOT NULL,workshop_id TEXT NOT NULL,
  staff_id TEXT REFERENCES js_person(person_id),closed_at INTEGER NOT NULL,
  CHECK(rule='lost' OR staff_id IS NOT NULL),
  UNIQUE(rule,target)
);
CREATE TABLE js_intake_confirmation (
  stop_id TEXT PRIMARY KEY NOT NULL REFERENCES js_safety_hold(stop_id),
  reviewer TEXT NOT NULL REFERENCES js_person(person_id),reviewed_at INTEGER NOT NULL
);
CREATE VIEW js_intake_history AS
  SELECT v.workshop_id,v.visit_id,v.visit_label,v.vehicle_id,car.model,car.vin_end,v.completed_on,
    ar.recorded_by,ar.recorded_at,h.stop_id,h.staff_id,cf.reviewer
  FROM js_arrival ar JOIN js_visit v USING(visit_id) JOIN js_vehicle car USING(vehicle_id)
  LEFT JOIN js_safety_hold h ON h.target=ar.visit_id AND h.rule='intake'
  LEFT JOIN js_intake_confirmation cf ON cf.stop_id=h.stop_id
  WHERE ar.decision='known' AND v.cancelled_at IS NULL;
CREATE VIEW js_overlap AS
  SELECT v.visit_id,CASE
    WHEN EXISTS(SELECT 1 FROM js_safety_hold h WHERE h.rule='intake' AND h.target=v.visit_id) THEN 'intake'
    WHEN EXISTS(SELECT 1 FROM js_arrival ar WHERE ar.visit_id=v.visit_id
      AND ar.decision IN ('recent','uncertain')) THEN 'intake'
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
  WHERE (src.kind='service' OR EXISTS(SELECT 1 FROM js_fiscal_identity i
      WHERE i.source_key=src.source_key AND i.kind=src.kind AND i.workshop_id=v.workshop_id))
    AND src.verified=1 AND src.file_hash IS NOT NULL AND r.revoked_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM js_safety_hold h WHERE h.rule='intake' AND h.target=v.visit_id
      AND NOT EXISTS(SELECT 1 FROM js_intake_confirmation cf WHERE cf.stop_id=h.stop_id))
    AND NOT EXISTS(SELECT 1 FROM js_arrival ar WHERE ar.visit_id=v.visit_id AND ar.decision IS NULL)
    AND NOT EXISTS(SELECT 1 FROM js_stop_scope x WHERE x.workshop_id=v.workshop_id
      AND (x.file_hash=src.file_hash OR x.source_key=src.source_key) AND x.account_id=r.account_id)
    AND (src.kind='service' OR NOT EXISTS(SELECT 1 FROM js_company co
      WHERE co.workshop_id=v.workshop_id AND co.party_id=src.party_id)
      OR EXISTS(SELECT 1 FROM js_mandate m WHERE m.workshop_id=v.workshop_id AND m.party_id=src.party_id
        AND m.account_id=r.account_id AND m.ended_at IS NULL))
    AND (v.completed_on BETWEEN r.valid_from AND COALESCE(r.valid_to,'9999-12-31')
      OR (src.kind='credit' AND r.valid_to IS NULL AND r.valid_from<=src.issued_on
        AND EXISTS(SELECT 1 FROM js_credit_delegate dl WHERE dl.credit_key=src.source_key AND dl.role_id=r.role_id)))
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
      (SELECT h.stop_id FROM js_safety_hold h WHERE h.rule='intake' AND h.target=c.visit_id),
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

CREATE TABLE js_supervisor (
  person_id TEXT PRIMARY KEY REFERENCES js_person(person_id), workshop_id TEXT NOT NULL
);
CREATE TABLE js_frozen (
  grant_id TEXT PRIMARY KEY REFERENCES js_grant(grant_id),
  freeze_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16))))
);
CREATE TABLE js_restore_request (
  request_id TEXT PRIMARY KEY NOT NULL,freeze_id TEXT NOT NULL,
  case_id TEXT NOT NULL REFERENCES js_transfer_case(case_id),
  proposed_by TEXT NOT NULL REFERENCES js_person(person_id),
  proposed_at INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('order','mandate')),
  confirmed_by TEXT REFERENCES js_person(person_id),confirmed_at INTEGER,
  UNIQUE(freeze_id,case_id),CHECK(confirmed_by IS NULL OR confirmed_by<>proposed_by)
);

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
    AND g.revoked_at IS NULL AND g.accepted_at IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM js_frozen f WHERE f.grant_id=g.grant_id);

-- Delegation requires an explicit, independently verified mapping to the
-- exact corrective PDF. It never gives access to the predecessor's PDF.
CREATE VIEW js_delegated_credit AS
  SELECT c.source_key,c.role_id,g.grant_id
  FROM js_candidate c JOIN js_credit_delegate dl ON dl.credit_key=c.source_key
    AND dl.credit_hash=c.file_hash AND dl.role_id=c.role_id
  JOIN js_mandate m ON m.mandate_id=dl.mandate_id AND m.account_id=c.account_id
    AND m.workshop_id=c.workshop_id AND m.party_id=c.party_id AND m.ended_at IS NULL
  JOIN js_vehicle_role r ON r.role_id=c.role_id AND r.valid_to IS NULL
  JOIN js_grant g ON g.grant_id=dl.invoice_grant AND g.accepted_at IS NOT NULL AND g.revoked_at IS NULL
  JOIN js_document d ON d.document_id=g.document_id AND d.source_key=c.original_source AND d.kind='invoice'
    AND d.party_id=c.party_id AND d.visit_id=c.visit_id AND d.vehicle_at_review=c.vehicle_id
    AND d.service_on=c.completed_on AND d.issued_on<=c.issued_on AND d.withdrawn_at IS NULL
  JOIN js_source_review src ON src.source_key=d.source_key AND src.verified=1 AND src.file_hash=d.file_hash
    AND src.visit_id=d.visit_id AND src.kind=d.kind AND src.party_id=d.party_id AND src.issued_on=d.issued_on
  WHERE c.kind='credit' AND EXISTS(SELECT 1 FROM js_fiscal_identity i WHERE i.source_key=d.source_key
      AND i.kind=d.kind AND i.workshop_id=c.workshop_id)
    AND NOT EXISTS(SELECT 1 FROM js_frozen f WHERE f.grant_id=g.grant_id)
    AND NOT EXISTS(SELECT 1 FROM js_overlap o WHERE o.visit_id=c.visit_id)
    AND NOT EXISTS(SELECT 1 FROM js_stop_scope x WHERE x.workshop_id=c.workshop_id
      AND x.account_id=g.account_id AND (x.file_hash=d.file_hash OR x.source_key=d.source_key));

CREATE VIEW js_eligible AS
  SELECT c.*,coalesce(i.grant_id,dl.grant_id) AS invoice_grant,i.label AS invoice_label
  FROM js_checked c LEFT JOIN js_invoice_recipient i ON c.kind='credit'
    AND i.source_key=c.original_source AND i.account_id=c.account_id AND i.party_id=c.party_id
    AND i.visit_id=c.visit_id AND i.issued_on<=c.issued_on
  LEFT JOIN js_delegated_credit dl ON dl.source_key=c.source_key AND dl.role_id=c.role_id
  WHERE c.kind<>'credit' OR i.grant_id IS NOT NULL OR dl.grant_id IS NOT NULL;

-- Only this view is used to discover, offer, accept and open files.
CREATE VIEW js_available AS
  SELECT g.grant_id, g.account_id, g.offered_at, g.accepted_at,
         CASE WHEN e.invoice_label IS NOT NULL THEN g.invoice_grant END AS invoice_grant,e.invoice_label,person.label AS sender,n.state AS notice,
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
    AND NOT EXISTS(SELECT 1 FROM js_frozen f WHERE f.grant_id=g.grant_id)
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
    'pdf_inline_authorized','pdf_download_authorized','card_blocked','transfer_checked','arrival_checked','restore_requested','restored','file_closed','corrected_grant','lost','intake','intake_confirmed')),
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

CREATE TRIGGER js_arrival_record AFTER UPDATE OF decision ON js_arrival
WHEN OLD.decision IS NULL AND NEW.decision IS NOT NULL
BEGIN
  INSERT INTO js_transfer_day SELECT workshop_id,vehicle_id,NEW.acquired_on
    FROM js_visit WHERE visit_id=NEW.visit_id AND NEW.acquired_on IS NOT NULL
    ON CONFLICT DO NOTHING;
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.recorded_at,NEW.recorded_by,'arrival_checked',NEW.visit_id);
END;

-- Once a transfer disrupts an existing grant, editing a date back cannot
-- release it. Record the freeze independently of the current role data.
CREATE VIEW js_new_freeze AS
  SELECT g.grant_id,v.workshop_id,v.vehicle_id,v.completed_on
  FROM js_grant g JOIN js_document d USING(document_id)
  JOIN js_visit v USING(visit_id) JOIN js_overlap o USING(visit_id)
  WHERE g.revoked_at IS NULL AND d.withdrawn_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM js_checked c WHERE c.source_key=d.source_key
      AND c.role_id=g.role_id AND c.account_id=g.account_id AND c.file_hash=d.file_hash);
CREATE TRIGGER js_freeze_role_INSERT AFTER INSERT ON js_vehicle_role
BEGIN
  INSERT INTO js_frozen(grant_id) SELECT grant_id FROM js_new_freeze
    WHERE (workshop_id=NEW.workshop_id AND vehicle_id=NEW.vehicle_id AND NEW.role='owner')
    ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER js_freeze_role_UPDATE AFTER UPDATE ON js_vehicle_role
BEGIN
  INSERT INTO js_frozen(grant_id) SELECT grant_id FROM js_new_freeze
    WHERE (workshop_id=OLD.workshop_id AND vehicle_id=OLD.vehicle_id AND OLD.role='owner') OR (workshop_id=NEW.workshop_id AND vehicle_id=NEW.vehicle_id AND NEW.role='owner')
    ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER js_freeze_role_DELETE AFTER DELETE ON js_vehicle_role
BEGIN
  INSERT INTO js_frozen(grant_id) SELECT grant_id FROM js_new_freeze
    WHERE (workshop_id=OLD.workshop_id AND vehicle_id=OLD.vehicle_id AND OLD.role='owner')
    ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER js_freeze_day AFTER INSERT ON js_transfer_day
BEGIN
  INSERT INTO js_frozen(grant_id) SELECT grant_id FROM js_new_freeze
    WHERE workshop_id=NEW.workshop_id AND vehicle_id=NEW.vehicle_id AND completed_on=NEW.transfer_on
    ON CONFLICT DO NOTHING;
END;

CREATE TRIGGER js_request_record AFTER INSERT ON js_restore_request
BEGIN
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.proposed_at,NEW.proposed_by,'restore_requested',NEW.request_id);
END;
CREATE TRIGGER js_restore_record AFTER UPDATE OF confirmed_by ON js_restore_request
WHEN OLD.confirmed_by IS NULL AND NEW.confirmed_by IS NOT NULL
BEGIN
  INSERT INTO js_transfer_review(case_id,reviewer,checked_at)
    VALUES(NEW.case_id,NEW.confirmed_by,NEW.confirmed_at) ON CONFLICT DO NOTHING;
  DELETE FROM js_frozen WHERE freeze_id=NEW.freeze_id;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'invalid freeze') END;
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.confirmed_at,NEW.confirmed_by,'restored',NEW.request_id);
END;

CREATE TRIGGER js_close_file AFTER INSERT ON js_file_stop
BEGIN
  UPDATE js_grant SET revoked_at=NEW.closed_at,revoked_by=NEW.staff_id
    WHERE account_id=NEW.account_id AND revoked_at IS NULL
      AND document_id IN (SELECT d.document_id FROM js_document d JOIN js_visit v USING(visit_id)
        WHERE v.workshop_id=NEW.workshop_id AND (d.file_hash=NEW.file_hash OR d.source_key=NEW.source_key
          OR d.source_key IN (SELECT source_key FROM js_fiscal_identity
            WHERE workshop_id=NEW.workshop_id AND fiscal_key=NEW.fiscal_key)));
  DELETE FROM js_import_hold WHERE workshop_id=NEW.workshop_id AND (file_hash=NEW.file_hash OR source_key=NEW.source_key
      OR source_key IN (SELECT source_key FROM js_fiscal_identity WHERE workshop_id=NEW.workshop_id AND fiscal_key=NEW.fiscal_key))
    AND json_array_length(intended)=1 AND json_extract(intended,'$[0]')=NEW.account_id;
  UPDATE js_import_hold SET intended=(SELECT json_group_array(value) FROM json_each(intended)
    WHERE value<>NEW.account_id) WHERE workshop_id=NEW.workshop_id AND (file_hash=NEW.file_hash OR source_key=NEW.source_key
      OR source_key IN (SELECT source_key FROM js_fiscal_identity WHERE workshop_id=NEW.workshop_id AND fiscal_key=NEW.fiscal_key));
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.closed_at,NEW.staff_id,'file_closed',NEW.stop_id);
END;

-- Per-account casework. Never returned to a customer. The frozen grant is
-- kept even if role data later changes or a transfer date is corrected.
CREATE VIEW js_office_file AS
  SELECT v.workshop_id,v.visit_id,v.visit_label,v.completed_on,d.label,d.source_key,d.file_hash,
    d.kind,g.account_id,p.label AS recipient,g.grant_id,g.accepted_at,g.offered_at,
    f.freeze_id,k.case_id,req.request_id,req.proposed_by,req.reason,
    car.model,car.vin_end, d.verified_at AS recorded,
    (SELECT fiscal_key FROM js_fiscal_identity i WHERE i.source_key=d.source_key AND i.workshop_id=v.workshop_id) AS fiscal_key,
    EXISTS(SELECT 1 FROM js_event ev WHERE ev.target_id=g.grant_id
      AND ev.action IN ('pdf_inline_authorized','pdf_download_authorized')) AS issued
  FROM js_grant g JOIN js_document d USING(document_id) JOIN js_visit v USING(visit_id)
  JOIN js_vehicle car USING(vehicle_id)
  JOIN js_person p ON p.person_id=g.account_id JOIN js_person author ON author.person_id=g.approved_by
  LEFT JOIN js_frozen f USING(grant_id)
  LEFT JOIN js_transfer_basis b ON f.grant_id IS NOT NULL AND b.source_key=d.source_key
    AND b.visit_id=d.visit_id AND b.vehicle_id=d.vehicle_at_review AND b.account_id=g.account_id
    AND b.role_id=g.role_id AND b.completed_on=d.service_on AND b.file_hash=d.file_hash
    AND b.kind=d.kind AND b.issued_on=d.issued_on AND b.party_id IS d.party_id
  LEFT JOIN js_transfer_case k ON k.basis=b.basis
  LEFT JOIN js_restore_request req ON req.freeze_id=f.freeze_id AND req.case_id=k.case_id
  WHERE author.workshop_id=v.workshop_id AND d.vehicle_at_review=v.vehicle_id
    AND g.revoked_at IS NULL AND d.withdrawn_at IS NULL AND v.cancelled_at IS NULL
  UNION ALL
  SELECT h.workshop_id,v.visit_id,v.visit_label,v.completed_on,h.label,h.source_key,h.file_hash,
    h.held_kind,p.person_id,p.label,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,car.model,car.vin_end,h.held_at,
    (SELECT fiscal_key FROM js_fiscal_identity i WHERE i.source_key=h.source_key AND i.workshop_id=h.workshop_id),0
  FROM js_import_hold h JOIN js_visit v USING(workshop_id,visit_id) JOIN js_vehicle car USING(vehicle_id)
  JOIN json_each(h.intended) item JOIN js_person p ON p.person_id=item.value AND p.role='customer'
  WHERE v.cancelled_at IS NULL
    AND (EXISTS(SELECT 1 FROM js_vehicle_role rel WHERE rel.workshop_id=h.workshop_id AND rel.account_id=p.person_id)
      OR EXISTS(SELECT 1 FROM js_activation ar WHERE ar.workshop_id=h.workshop_id AND ar.account_id=p.person_id))
    AND NOT EXISTS(SELECT 1 FROM js_stop_scope x
    WHERE x.account_id=p.person_id AND (x.file_hash=h.file_hash OR x.source_key=h.source_key) AND x.workshop_id=h.workshop_id);
CREATE VIEW js_intake_queue AS
  SELECT v.workshop_id,v.visit_id,v.visit_label,v.vehicle_id,car.model,car.vin_end,v.completed_on
  FROM js_arrival ar JOIN js_visit v USING(visit_id) JOIN js_vehicle car USING(vehicle_id)
  WHERE ar.decision IS NULL AND v.cancelled_at IS NULL;

CREATE TRIGGER js_record_correction AFTER INSERT ON js_grant
WHEN EXISTS(SELECT 1 FROM js_file_stop x JOIN js_document d USING(source_key,file_hash)
  WHERE d.document_id=NEW.document_id AND x.account_id<>NEW.account_id)
BEGIN
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.approved_at,NEW.approved_by,'corrected_grant',NEW.grant_id);
END;

CREATE TRIGGER js_safety_fixed BEFORE UPDATE ON js_safety_hold BEGIN SELECT RAISE(ABORT,'held'); END;
CREATE TRIGGER js_safety_kept BEFORE DELETE ON js_safety_hold BEGIN SELECT RAISE(ABORT,'held'); END;
CREATE TRIGGER js_apply_loss AFTER INSERT ON js_safety_hold WHEN NEW.rule='lost'
BEGIN
  UPDATE js_person SET disabled_at=COALESCE(disabled_at,NEW.closed_at)
    WHERE person_id=NEW.target AND role='customer' AND EXISTS(
      SELECT 1 FROM js_activation WHERE account_id=NEW.target AND workshop_id=NEW.workshop_id);
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'unknown registration') END;
  DELETE FROM js_session WHERE person_id=NEW.target;
  UPDATE js_activation SET card_hash=NULL,renew_hash=NULL,challenge_hash=NULL,
    challenge_kind=NULL,otp_hash=NULL,otp_until=NULL WHERE account_id=NEW.target;
  INSERT INTO js_event(happened_at,actor_id,action,target_id) VALUES(NEW.closed_at,NULL,'lost',NEW.stop_id);
END;
CREATE TRIGGER js_challenge_intake AFTER INSERT ON js_safety_hold WHEN NEW.rule='intake'
BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM js_intake_history
    WHERE visit_id=NEW.target AND workshop_id=NEW.workshop_id AND stop_id=NEW.stop_id)
    THEN RAISE(ABORT,'intake mismatch') END;
  INSERT INTO js_frozen(grant_id) SELECT g.grant_id FROM js_grant g JOIN js_document d USING(document_id)
    WHERE d.visit_id=NEW.target AND g.revoked_at IS NULL AND d.withdrawn_at IS NULL
    ON CONFLICT(grant_id) DO UPDATE SET freeze_id=excluded.freeze_id;
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.closed_at,NEW.staff_id,'intake',NEW.stop_id);
END;
CREATE TRIGGER js_confirm_intake AFTER INSERT ON js_intake_confirmation
BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM js_intake_history h
    JOIN js_supervisor sp ON sp.workshop_id=h.workshop_id AND sp.person_id=NEW.reviewer
    JOIN js_person p ON p.person_id=sp.person_id AND p.workshop_id=h.workshop_id
    WHERE h.stop_id=NEW.stop_id AND h.staff_id<>NEW.reviewer AND p.disabled_at IS NULL AND p.role='staff')
    THEN RAISE(ABORT,'invalid approval') END;
  INSERT INTO js_event(happened_at,actor_id,action,target_id)
    VALUES(NEW.reviewed_at,NEW.reviewer,'intake_confirmed',NEW.stop_id);
END;
