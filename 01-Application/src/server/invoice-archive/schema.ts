export const correctionTables = ['invoice_corrections'] as const;

export const invoiceArchiveSchema = `
UPDATE application_metadata SET schema_version=33 WHERE singleton=1;
CREATE TABLE invoice_corrections (
  id TEXT PRIMARY KEY NOT NULL,
  invoice_id TEXT NOT NULL REFERENCES reception_documents(id),
  revision INTEGER NOT NULL CHECK(revision>0),
  previous_id TEXT REFERENCES invoice_corrections(id),
  number TEXT NOT NULL UNIQUE, locale TEXT NOT NULL CHECK(locale IN ('de','ru')),
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id), issued_at INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 300),
  request_hash TEXT NOT NULL, snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
  pdf BLOB NOT NULL CHECK(length(pdf)>0),
  UNIQUE(invoice_id,revision)
) STRICT;
CREATE TRIGGER invoice_corrections_chain BEFORE INSERT ON invoice_corrections
WHEN NOT EXISTS (SELECT 1 FROM reception_documents WHERE id=NEW.invoice_id AND kind='invoice')
  OR NEW.revision != (SELECT coalesce(max(revision),0)+1 FROM invoice_corrections WHERE invoice_id=NEW.invoice_id)
  OR NEW.previous_id IS NOT (SELECT id FROM invoice_corrections WHERE invoice_id=NEW.invoice_id ORDER BY revision DESC LIMIT 1)
BEGIN SELECT RAISE(ABORT,'INVALID_CORRECTION_CHAIN'); END;
CREATE TRIGGER invoice_corrections_no_update BEFORE UPDATE ON invoice_corrections BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER invoice_corrections_no_delete BEFORE DELETE ON invoice_corrections BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE INDEX reception_invoices_archive ON reception_documents(issued_at DESC,id DESC) WHERE kind='invoice';
`;
