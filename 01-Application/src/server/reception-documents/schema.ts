export const receptionDocumentTables = ['document_issuers', 'reception_documents'] as const;

export const receptionDocumentSchema = `
UPDATE application_metadata SET schema_version=32 WHERE singleton=1;
CREATE TABLE document_issuers (
  version INTEGER PRIMARY KEY CHECK(version>0), name TEXT NOT NULL, address TEXT NOT NULL,
  iban TEXT NOT NULL, tax_id TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE reception_documents (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
  acceptance_id TEXT NOT NULL REFERENCES commercial_acceptances(id), version INTEGER NOT NULL CHECK(version>0),
  number TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('invoice','confirmation')),
  locale TEXT NOT NULL CHECK(locale IN ('de','ru')), actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
  issued_at INTEGER NOT NULL, request_hash TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK(amount_cents>=0),
  paid_cents INTEGER NOT NULL CHECK(paid_cents>=amount_cents), due_cents INTEGER NOT NULL CHECK(due_cents>=0),
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)), pdf BLOB NOT NULL CHECK(length(pdf)>0),
  UNIQUE(order_id,version)
) STRICT;
CREATE UNIQUE INDEX reception_invoice_once ON reception_documents(order_id) WHERE kind='invoice';
` + receptionDocumentTables.map(table => `
CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`).join('');
