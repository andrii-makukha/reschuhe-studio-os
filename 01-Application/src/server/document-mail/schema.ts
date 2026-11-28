export const documentMailSchema = `
UPDATE application_metadata SET schema_version=35 WHERE singleton=1;
CREATE TABLE document_mail (
  id TEXT PRIMARY KEY NOT NULL, order_id TEXT NOT NULL REFERENCES orders(id),
  document_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('invoice','confirmation','correction','card')),
  number TEXT NOT NULL, recipient TEXT NOT NULL COLLATE NOCASE, recipient_name TEXT NOT NULL, sender TEXT NOT NULL,
  locale TEXT NOT NULL CHECK(locale IN ('de','ru')), subject TEXT NOT NULL, body_text TEXT NOT NULL,
  pdf_hash TEXT NOT NULL CHECK(length(pdf_hash)=64), actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
  created_at INTEGER NOT NULL, instance TEXT NOT NULL, previous_id TEXT REFERENCES document_mail(id),
  state TEXT NOT NULL DEFAULT 'submitting' CHECK(state IN ('submitting','accepted','failed','unknown','checkedAccepted','checkedFailed')),
  finished_at INTEGER, reviewer_id TEXT REFERENCES employee_accounts(id), reviewed_at INTEGER
) STRICT;
CREATE INDEX document_mail_order ON document_mail(order_id,created_at DESC);
CREATE UNIQUE INDEX document_mail_first ON document_mail(order_id,document_id,recipient) WHERE previous_id IS NULL;
CREATE UNIQUE INDEX document_mail_successor ON document_mail(previous_id) WHERE previous_id IS NOT NULL;
CREATE TRIGGER document_mail_immutable BEFORE UPDATE OF id,order_id,document_id,kind,number,recipient,recipient_name,sender,locale,subject,body_text,pdf_hash,actor_id,created_at,instance,previous_id ON document_mail
BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER document_mail_outcome BEFORE UPDATE ON document_mail
WHEN NOT ((OLD.state='submitting' AND NEW.state IN ('accepted','failed','unknown') AND NEW.finished_at IS NOT NULL)
 OR (OLD.state IN ('unknown','submitting') AND NEW.state IN ('checkedAccepted','checkedFailed') AND NEW.reviewer_id IS NOT NULL AND NEW.reviewed_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'INVALID_MAIL_STATE'); END;
CREATE TRIGGER document_mail_no_delete BEFORE DELETE ON document_mail BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`;
