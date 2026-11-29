export const mailboxCheckSchema = `
UPDATE application_metadata SET schema_version=37 WHERE singleton=1;
CREATE TABLE mailbox_checks (
  id TEXT PRIMARY KEY NOT NULL, order_id TEXT NOT NULL REFERENCES orders(id),
  sender TEXT NOT NULL COLLATE NOCASE, locale TEXT NOT NULL CHECK(locale IN ('de','ru')),
  subject TEXT NOT NULL, body_text TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
  created_at INTEGER NOT NULL, instance TEXT NOT NULL, previous_id TEXT REFERENCES mailbox_checks(id),
  state TEXT NOT NULL DEFAULT 'submitting' CHECK(state IN ('submitting','accepted','failed','unknown','checkedAccepted','checkedFailed')),
  finished_at INTEGER, reviewer_id TEXT REFERENCES employee_accounts(id), reviewed_at INTEGER
) STRICT;
CREATE INDEX mailbox_checks_order ON mailbox_checks(order_id,created_at DESC);
CREATE UNIQUE INDEX mailbox_checks_first ON mailbox_checks(order_id,sender) WHERE previous_id IS NULL;
CREATE UNIQUE INDEX mailbox_checks_successor ON mailbox_checks(previous_id) WHERE previous_id IS NOT NULL;
CREATE TRIGGER mailbox_checks_immutable BEFORE UPDATE OF id,order_id,sender,locale,subject,body_text,actor_id,created_at,instance,previous_id ON mailbox_checks
BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER mailbox_checks_outcome BEFORE UPDATE ON mailbox_checks
WHEN NOT ((OLD.state='submitting' AND NEW.state IN ('accepted','failed','unknown') AND NEW.finished_at IS NOT NULL)
 OR (OLD.state IN ('unknown','submitting') AND NEW.state IN ('checkedAccepted','checkedFailed') AND NEW.reviewer_id IS NOT NULL AND NEW.reviewed_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'INVALID_MAIL_STATE'); END;
CREATE TRIGGER mailbox_checks_no_delete BEFORE DELETE ON mailbox_checks BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`;
