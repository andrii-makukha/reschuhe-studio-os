/** Pure versioned customer DDL. Importing this module never opens or migrates a database. */
export const CUSTOMER_WORKSPACE_SCHEMA_SQL = `
CREATE TABLE customer_accounts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  kind TEXT NOT NULL CHECK(kind IN ('B2C','B2B')),
  display_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('active','archived')),
  version INTEGER NOT NULL CHECK(version>=1),
  private_customer_id TEXT,
  organization_id TEXT,
  name_search TEXT NOT NULL,
  name_sort TEXT NOT NULL,
  phone_raw TEXT CHECK(phone_raw IS NULL OR length(phone_raw) BETWEEN 1 AND 80),
  phone_search TEXT,
  email_raw TEXT CHECK(email_raw IS NULL OR length(email_raw) BETWEEN 1 AND 254),
  email_search TEXT,
  address_street TEXT CHECK(address_street IS NULL OR length(address_street) BETWEEN 1 AND 160),
  address_house_number TEXT CHECK(address_house_number IS NULL OR length(address_house_number) BETWEEN 1 AND 32),
  address_extra TEXT CHECK(address_extra IS NULL OR length(address_extra) BETWEEN 1 AND 160),
  address_postal_code TEXT CHECK(address_postal_code IS NULL OR length(address_postal_code) BETWEEN 1 AND 32),
  address_city TEXT CHECK(address_city IS NULL OR length(address_city) BETWEEN 1 AND 120),
  address_country_code TEXT CHECK(address_country_code IS NULL OR address_country_code GLOB '[A-Z][A-Z]'),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  updated_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  UNIQUE(id,kind),
  CHECK((phone_raw IS NULL)=(phone_search IS NULL)),
  CHECK((email_raw IS NULL)=(email_search IS NULL)),
  CHECK((kind='B2C' AND private_customer_id IS NOT NULL AND private_customer_id=id AND organization_id IS NULL)
     OR (kind='B2B' AND organization_id IS NOT NULL AND organization_id=id AND private_customer_id IS NULL)),
  CHECK((kind='B2C' AND CAST(substr(display_number,3) AS INTEGER)>0
    AND display_number='K-' || printf('%06d',CAST(substr(display_number,3) AS INTEGER)))
    OR (kind='B2B' AND CAST(substr(display_number,5) AS INTEGER)>0
    AND display_number='ORG-' || printf('%06d',CAST(substr(display_number,5) AS INTEGER)))),
  FOREIGN KEY(private_customer_id) REFERENCES private_customers(account_id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(organization_id) REFERENCES organizations(account_id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX customer_accounts_kind_status_name ON customer_accounts(kind,status,name_sort,id);
CREATE INDEX customer_accounts_status_number ON customer_accounts(status,display_number,id);
CREATE INDEX customer_accounts_phone ON customer_accounts(phone_search);
CREATE INDEX customer_accounts_email ON customer_accounts(email_search);
CREATE TABLE private_customers (
  account_id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL DEFAULT 'B2C' CHECK(kind='B2C'),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 200),
  first_name TEXT CHECK(first_name IS NULL OR length(trim(first_name)) BETWEEN 1 AND 100),
  last_name TEXT CHECK(last_name IS NULL OR length(trim(last_name)) BETWEEN 1 AND 100),
  FOREIGN KEY(account_id,kind) REFERENCES customer_accounts(id,kind) ON DELETE RESTRICT
) STRICT;
CREATE TABLE organizations (
  account_id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL DEFAULT 'B2B' CHECK(kind='B2B'),
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
  legal_name TEXT CHECK(legal_name IS NULL OR length(trim(legal_name)) BETWEEN 1 AND 200),
  trading_name TEXT CHECK(trading_name IS NULL OR length(trim(trading_name)) BETWEEN 1 AND 200),
  primary_contact_id TEXT,
  FOREIGN KEY(account_id,kind) REFERENCES customer_accounts(id,kind) ON DELETE RESTRICT,
  FOREIGN KEY(account_id,primary_contact_id) REFERENCES organization_contacts(organization_id,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE TABLE organization_units (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  organization_id TEXT NOT NULL REFERENCES organizations(account_id) ON DELETE RESTRICT,
  parent_id TEXT,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
  name_search TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','archived')),
  version INTEGER NOT NULL CHECK(version>=1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  updated_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  UNIQUE(organization_id,id),
  CHECK(parent_id IS NULL OR parent_id<>id),
  FOREIGN KEY(organization_id,parent_id) REFERENCES organization_units(organization_id,id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX organization_units_parent ON organization_units(organization_id,parent_id,status,id);
CREATE TABLE organization_contacts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  organization_id TEXT NOT NULL REFERENCES organizations(account_id) ON DELETE RESTRICT,
  unit_id TEXT,
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 1 AND 200),
  first_name TEXT CHECK(first_name IS NULL OR length(trim(first_name)) BETWEEN 1 AND 100),
  last_name TEXT CHECK(last_name IS NULL OR length(trim(last_name)) BETWEEN 1 AND 100),
  role_label TEXT CHECK(role_label IS NULL OR length(trim(role_label)) BETWEEN 1 AND 160),
  phone_raw TEXT CHECK(phone_raw IS NULL OR length(phone_raw) BETWEEN 1 AND 80),
  phone_search TEXT,
  email_raw TEXT CHECK(email_raw IS NULL OR length(email_raw) BETWEEN 1 AND 254),
  email_search TEXT,
  name_search TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','archived')),
  version INTEGER NOT NULL CHECK(version>=1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  updated_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  UNIQUE(organization_id,id),
  CHECK((phone_raw IS NULL)=(phone_search IS NULL)),
  CHECK((email_raw IS NULL)=(email_search IS NULL)),
  FOREIGN KEY(organization_id,unit_id) REFERENCES organization_units(organization_id,id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX organization_contacts_org_status ON organization_contacts(organization_id,status,id);
CREATE INDEX organization_contacts_phone ON organization_contacts(phone_search);
CREATE INDEX organization_contacts_email ON organization_contacts(email_search);
CREATE TABLE customer_sequences (
  kind TEXT PRIMARY KEY NOT NULL CHECK(kind IN ('B2C','B2B')),
  next_value INTEGER NOT NULL CHECK(next_value BETWEEN 1 AND 9007199254740991)
) STRICT;
INSERT INTO customer_sequences(kind,next_value) VALUES('B2C',1),('B2B',1);
CREATE TABLE customer_commands (
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  command_id TEXT NOT NULL CHECK(length(command_id) BETWEEN 8 AND 128),
  operation TEXT NOT NULL CHECK(length(operation) BETWEEN 1 AND 80),
  payload_digest TEXT NOT NULL CHECK(length(payload_digest)=64),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  completed_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>=completed_at),
  PRIMARY KEY(actor_id,command_id)
) STRICT;
CREATE TABLE customer_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  account_id TEXT NOT NULL REFERENCES customer_accounts(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('created','updated','archived','restored')),
  entity_type TEXT NOT NULL CHECK(entity_type IN ('account','contact','unit')),
  entity_id TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  occurred_at INTEGER NOT NULL,
  command_id TEXT NOT NULL CHECK(length(command_id) BETWEEN 8 AND 128),
  previous_version INTEGER CHECK(previous_version IS NULL OR previous_version>=1),
  version INTEGER NOT NULL CHECK(version>=1),
  account_version INTEGER NOT NULL CHECK(account_version>=1),
  changed_fields_json TEXT NOT NULL CHECK(json_valid(changed_fields_json) AND json_type(changed_fields_json)='array')
) STRICT;
CREATE INDEX customer_events_account_time ON customer_events(account_id,occurred_at,id);
CREATE TRIGGER customer_accounts_immutable BEFORE UPDATE ON customer_accounts
WHEN NEW.id IS NOT OLD.id OR NEW.kind IS NOT OLD.kind OR NEW.display_number IS NOT OLD.display_number
  OR NEW.private_customer_id IS NOT OLD.private_customer_id OR NEW.organization_id IS NOT OLD.organization_id
  OR NEW.created_at IS NOT OLD.created_at OR NEW.created_by IS NOT OLD.created_by
BEGIN SELECT RAISE(ABORT,'CUSTOMER_IMMUTABLE'); END;
CREATE TRIGGER organization_units_immutable BEFORE UPDATE ON organization_units
WHEN NEW.id IS NOT OLD.id OR NEW.organization_id IS NOT OLD.organization_id
  OR NEW.created_at IS NOT OLD.created_at OR NEW.created_by IS NOT OLD.created_by
BEGIN SELECT RAISE(ABORT,'CUSTOMER_IMMUTABLE'); END;
CREATE TRIGGER organization_contacts_immutable BEFORE UPDATE ON organization_contacts
WHEN NEW.id IS NOT OLD.id OR NEW.organization_id IS NOT OLD.organization_id
  OR NEW.created_at IS NOT OLD.created_at OR NEW.created_by IS NOT OLD.created_by
BEGIN SELECT RAISE(ABORT,'CUSTOMER_IMMUTABLE'); END;
CREATE TRIGGER organization_units_cycle_insert AFTER INSERT ON organization_units WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'CUSTOMER_UNIT_CYCLE') WHERE EXISTS (
    WITH RECURSIVE ancestors(id) AS (
      SELECT NEW.parent_id
      UNION
      SELECT u.parent_id FROM organization_units u JOIN ancestors a ON u.id=a.id
        WHERE u.organization_id=NEW.organization_id AND u.parent_id IS NOT NULL
    ) SELECT 1 FROM ancestors WHERE id=NEW.id
  );
END;
CREATE TRIGGER organization_units_cycle_update AFTER UPDATE OF parent_id ON organization_units WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'CUSTOMER_UNIT_CYCLE') WHERE EXISTS (
    WITH RECURSIVE ancestors(id) AS (
      SELECT NEW.parent_id
      UNION
      SELECT u.parent_id FROM organization_units u JOIN ancestors a ON u.id=a.id
        WHERE u.organization_id=NEW.organization_id AND u.parent_id IS NOT NULL
    ) SELECT 1 FROM ancestors WHERE id=NEW.id
  );
END;
CREATE TRIGGER organizations_primary_insert BEFORE INSERT ON organizations WHEN NEW.primary_contact_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'CUSTOMER_PRIMARY_CONTACT') WHERE NOT EXISTS (
    SELECT 1 FROM organization_contacts c WHERE c.id=NEW.primary_contact_id AND c.organization_id=NEW.account_id AND c.status='active'
  );
END;
CREATE TRIGGER organizations_primary_update BEFORE UPDATE OF primary_contact_id ON organizations WHEN NEW.primary_contact_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT,'CUSTOMER_PRIMARY_CONTACT') WHERE NOT EXISTS (
    SELECT 1 FROM organization_contacts c WHERE c.id=NEW.primary_contact_id AND c.organization_id=NEW.account_id AND c.status='active'
  );
END;
CREATE TRIGGER organization_contacts_archive_primary BEFORE UPDATE OF status ON organization_contacts
WHEN NEW.status='archived' AND EXISTS(SELECT 1 FROM organizations o WHERE o.account_id=NEW.organization_id AND o.primary_contact_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'CUSTOMER_PRIMARY_CONTACT'); END;
CREATE TRIGGER customer_events_owner BEFORE INSERT ON customer_events
WHEN (NEW.entity_type='account' AND NEW.entity_id<>NEW.account_id)
  OR (NEW.entity_type='contact' AND NOT EXISTS(SELECT 1 FROM organization_contacts c WHERE c.id=NEW.entity_id AND c.organization_id=NEW.account_id))
  OR (NEW.entity_type='unit' AND NOT EXISTS(SELECT 1 FROM organization_units u WHERE u.id=NEW.entity_id AND u.organization_id=NEW.account_id))
BEGIN SELECT RAISE(ABORT,'CUSTOMER_EVENT_OWNER'); END;
`;
