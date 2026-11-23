export const signingTables=['signing_issues','signed_customer_documents','customer_consent_withdrawals'] as const;
export const signingSchema=`
UPDATE application_metadata SET schema_version=22 WHERE singleton=1;
CREATE TABLE signing_issues (
 id TEXT PRIMARY KEY NOT NULL, account_id TEXT NOT NULL REFERENCES customer_accounts(id),
 issuer TEXT NOT NULL REFERENCES employee_accounts(id), issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 token_hash TEXT NOT NULL, document_hash TEXT NOT NULL, snapshot TEXT NOT NULL
) STRICT;
CREATE INDEX signing_by_account ON signing_issues(account_id,issued_at);
CREATE TABLE signed_customer_documents (
 issue_id TEXT PRIMARY KEY NOT NULL REFERENCES signing_issues(id), received_by TEXT NOT NULL REFERENCES employee_accounts(id),
 received_at INTEGER NOT NULL, signed_data TEXT NOT NULL
) STRICT;
CREATE TABLE customer_consent_withdrawals (
 issue_id TEXT NOT NULL REFERENCES signed_customer_documents(issue_id),
 purpose TEXT NOT NULL CHECK(purpose IN ('evidence','marketing')), actor TEXT NOT NULL REFERENCES employee_accounts(id),
 at INTEGER NOT NULL, PRIMARY KEY(issue_id,purpose)
) STRICT;
${signingTables.map(table=>`
CREATE TRIGGER ${table}_fixed_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER ${table}_fixed_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`).join('')}
`;
