-- Disposable empty A and B databases ONLY. The log is also the outbox.
CREATE TABLE lab_event(
  seq INTEGER PRIMARY KEY CHECK(seq BETWEEN 1 AND 20),
  ref TEXT NOT NULL UNIQUE,
  action TEXT NOT NULL CHECK(action IN ('lost','contact','transfer','staff_off','intake','stop','replace')),
  subject TEXT NOT NULL,
  value TEXT NOT NULL
);
CREATE TABLE lab_receipt(
  seq INTEGER PRIMARY KEY REFERENCES lab_event(seq),
  digest TEXT NOT NULL CHECK(length(digest)=64)
);
CREATE VIEW lab_pending AS
  SELECT e.seq,e.ref,e.action,'Čeká na potvrzení do oddělené evidence' AS warning
  FROM lab_event e LEFT JOIN lab_receipt r USING(seq) WHERE r.seq IS NULL;
CREATE TRIGGER lab_next BEFORE INSERT ON lab_event
WHEN NEW.seq<>(SELECT COALESCE(max(seq),0)+1 FROM lab_event)
BEGIN SELECT RAISE(ABORT,'sequence'); END;
CREATE TRIGGER lab_keep BEFORE DELETE ON lab_event BEGIN SELECT RAISE(ABORT,'fixed'); END;
CREATE TRIGGER lab_fixed BEFORE UPDATE ON lab_event BEGIN SELECT RAISE(ABORT,'fixed'); END;
CREATE TRIGGER lab_keep_ack BEFORE DELETE ON lab_receipt BEGIN SELECT RAISE(ABORT,'fixed'); END;
CREATE TRIGGER lab_fixed_ack BEFORE UPDATE ON lab_receipt BEGIN SELECT RAISE(ABORT,'fixed'); END;

-- Local rehearsal evidence. Must also be anchored independently before live use.
CREATE TABLE lab_review(code TEXT PRIMARY KEY NOT NULL, evidence TEXT NOT NULL);
