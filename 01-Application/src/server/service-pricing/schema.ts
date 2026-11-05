import { ORDER_WORKSPACE_SCHEMA_SQL } from '../order-workspace/schema';

/** Pure migration-four DDL: imports perform no database or filesystem operations. */
export const PRICING_TABLE_NAMES = [
  'service_catalog', 'service_catalog_revisions', 'tax_configuration_versions', 'service_price_versions',
  'commercial_drafts', 'commercial_lines', 'commercial_acceptances', 'pricing_commands', 'pricing_events',
] as const;
const orderColumns = 'id,account_id,kind,lifecycle,display_number,version,contact_id,unit_id,notes,customer_snapshot_json,contact_snapshot_json,unit_snapshot_json,created_at,updated_at,registered_at,created_by,updated_by,registered_by';
const revisedOrdersTable = ORDER_WORKSPACE_SCHEMA_SQL.slice(
  ORDER_WORKSPACE_SCHEMA_SQL.indexOf('CREATE TABLE orders ('), ORDER_WORKSPACE_SCHEMA_SQL.indexOf('CREATE INDEX orders_account_time'),
).replace('CREATE TABLE orders (', 'CREATE TABLE orders_next (')
  .replace("'Draft','Registered','HandedOver'", "'Draft','Registered','Accepted','HandedOver'")
  .replace("'Registered','HandedOver'", "'Registered','Accepted','HandedOver'");
const immutableOrderTrigger = `CREATE TRIGGER orders_immutable BEFORE UPDATE ON orders
WHEN NEW.id IS NOT OLD.id OR NEW.account_id IS NOT OLD.account_id OR NEW.kind IS NOT OLD.kind
  OR NEW.created_at IS NOT OLD.created_at OR NEW.created_by IS NOT OLD.created_by
  OR NOT (
    (OLD.lifecycle='Draft' AND NEW.lifecycle IN ('Draft','Registered'))
    OR (OLD.lifecycle='Registered' AND NEW.lifecycle='Accepted' AND NEW.version=OLD.version+1
      AND NEW.display_number IS OLD.display_number AND NEW.contact_id IS OLD.contact_id AND NEW.unit_id IS OLD.unit_id
      AND NEW.notes IS OLD.notes AND NEW.customer_snapshot_json IS OLD.customer_snapshot_json
      AND NEW.contact_snapshot_json IS OLD.contact_snapshot_json AND NEW.unit_snapshot_json IS OLD.unit_snapshot_json
      AND NEW.registered_at IS OLD.registered_at AND NEW.registered_by IS OLD.registered_by)
  )
BEGIN SELECT RAISE(ABORT,'ORDER_IMMUTABLE'); END;`;
const frozenTriggers = [...ORDER_WORKSPACE_SCHEMA_SQL.matchAll(/CREATE TRIGGER (\w+)[\s\S]+?END;/g)];
const dropOrderTriggers = frozenTriggers.map(match => `DROP TRIGGER ${match[1]};`).join('\n');
const restoredOrderTriggers = frozenTriggers.map(match => {
  if (match[1] === 'orders_immutable') return immutableOrderTrigger;
  if (match[1] === 'orders_registered_insert') return match[0].replace("NEW.lifecycle='Registered'", "NEW.lifecycle IN ('Registered','Accepted')");
  if (match[1] === 'order_items_owner_insert') return match[0].replace("id=NEW.order_id)='Registered'", "id=NEW.order_id) IN ('Registered','Accepted')");
  if (match[1] === 'active_asset_visits_registered_delete') return match[0].replace("id=OLD.order_id)='Registered'", "id=OLD.order_id) IN ('Registered','Accepted')");
  return match[0];
}).join('\n');

const pricingTables = `
CREATE TABLE service_catalog (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  code TEXT NOT NULL UNIQUE CHECK(length(trim(code)) BETWEEN 1 AND 40),
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  FOREIGN KEY(id,version) REFERENCES service_catalog_revisions(service_id,version) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE TABLE service_catalog_revisions (
  service_id TEXT NOT NULL REFERENCES service_catalog(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
  name_de TEXT NOT NULL CHECK(length(trim(name_de)) BETWEEN 1 AND 160),
  name_ru TEXT NOT NULL CHECK(length(trim(name_ru)) BETWEEN 1 AND 160),
  description_de TEXT CHECK(description_de IS NULL OR length(description_de) BETWEEN 1 AND 1000),
  description_ru TEXT CHECK(description_ru IS NULL OR length(description_ru) BETWEEN 1 AND 1000),
  direction TEXT NOT NULL CHECK(direction IN ('cleaning','care','drying','disinfection','protection')),
  units_json TEXT NOT NULL CHECK(json_valid(units_json) AND json_type(units_json)='array' AND json_array_length(units_json) BETWEEN 1 AND 2),
  categories_json TEXT NOT NULL CHECK(json_valid(categories_json) AND json_type(categories_json)='array' AND json_array_length(categories_json)<=20),
  status TEXT NOT NULL CHECK(status IN ('active','archived')),
  recorded_at INTEGER NOT NULL,
  recorded_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  PRIMARY KEY(service_id,version)
) STRICT;
CREATE INDEX service_catalog_revisions_time ON service_catalog_revisions(service_id,recorded_at DESC,version DESC);
CREATE TABLE tax_configuration_versions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  code TEXT NOT NULL CHECK(length(trim(code)) BETWEEN 1 AND 40),
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
  is_current INTEGER NOT NULL CHECK(is_current IN (0,1)),
  label TEXT NOT NULL CHECK(length(trim(label)) BETWEEN 1 AND 160),
  mode TEXT NOT NULL CHECK(mode IN ('vat','unsupported')),
  rate_bps INTEGER CHECK(rate_bps IS NULL OR rate_bps BETWEEN 0 AND 10000),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
  active INTEGER NOT NULL CHECK(active IN (0,1)),
  recorded_at INTEGER NOT NULL,
  recorded_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  UNIQUE(code,version),
  CHECK(mode<>'vat' OR rate_bps IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX tax_configuration_current ON tax_configuration_versions(code) WHERE is_current=1;
CREATE TABLE service_price_versions (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  service_id TEXT NOT NULL REFERENCES service_catalog(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK(kind IN ('B2C','B2B')),
  unit TEXT NOT NULL CHECK(unit IN ('pair','piece')),
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
  is_current INTEGER NOT NULL CHECK(is_current IN (0,1)),
  amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 1 AND 9007199254740991),
  basis TEXT NOT NULL CHECK(basis IN ('NET','GROSS')),
  currency TEXT NOT NULL CHECK(currency='EUR'),
  tax_configuration_id TEXT NOT NULL REFERENCES tax_configuration_versions(id) ON DELETE RESTRICT,
  source_note TEXT NOT NULL CHECK(length(trim(source_note)) BETWEEN 1 AND 1000),
  active INTEGER NOT NULL CHECK(active IN (0,1)),
  recorded_at INTEGER NOT NULL,
  recorded_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  UNIQUE(service_id,kind,unit,version),
  UNIQUE(id,service_id)
) STRICT;
CREATE UNIQUE INDEX service_price_current ON service_price_versions(service_id,kind,unit) WHERE is_current=1;
CREATE TABLE commercial_drafts (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  UNIQUE(id,order_id)
) STRICT;
CREATE TABLE commercial_lines (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  draft_id TEXT NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  order_item_id TEXT NOT NULL,
  service_id TEXT NOT NULL REFERENCES service_catalog(id) ON DELETE RESTRICT,
  service_version INTEGER NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('catalog','manual','free')),
  price_version_id TEXT,
  unit_price_cents INTEGER CHECK(unit_price_cents IS NULL OR unit_price_cents BETWEEN 0 AND 9007199254740991),
  basis TEXT CHECK(basis IS NULL OR basis IN ('NET','GROSS')),
  tax_configuration_id TEXT REFERENCES tax_configuration_versions(id) ON DELETE RESTRICT,
  reason TEXT CHECK(reason IS NULL OR length(trim(reason)) BETWEEN 1 AND 1000),
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  FOREIGN KEY(draft_id,order_id) REFERENCES commercial_drafts(id,order_id) ON DELETE RESTRICT,
  FOREIGN KEY(order_id,order_item_id) REFERENCES order_items(order_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(service_id,service_version) REFERENCES service_catalog_revisions(service_id,version) ON DELETE RESTRICT,
  FOREIGN KEY(price_version_id,service_id) REFERENCES service_price_versions(id,service_id) ON DELETE RESTRICT,
  UNIQUE(draft_id,order_item_id,service_id),
  CHECK((source='catalog' AND reason IS NULL
      AND ((price_version_id IS NULL AND unit_price_cents IS NULL AND basis IS NULL AND tax_configuration_id IS NULL)
        OR (price_version_id IS NOT NULL AND unit_price_cents>0 AND basis IS NOT NULL AND tax_configuration_id IS NOT NULL)))
    OR (source='manual' AND price_version_id IS NULL AND (unit_price_cents IS NULL OR unit_price_cents>0) AND reason IS NOT NULL)
    OR (source='free' AND price_version_id IS NULL AND unit_price_cents=0 AND reason IS NOT NULL))
) STRICT;
CREATE INDEX commercial_lines_order ON commercial_lines(order_id,order_item_id,id);
CREATE TABLE commercial_acceptances (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
  draft_id TEXT NOT NULL UNIQUE,
  draft_version INTEGER NOT NULL CHECK(draft_version BETWEEN 1 AND 9007199254740991),
  order_version INTEGER NOT NULL CHECK(order_version BETWEEN 1 AND 9007199254740991),
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json) AND json_type(snapshot_json)='object'),
  recorded_at INTEGER NOT NULL,
  recorded_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  agreement_method TEXT NOT NULL CHECK(agreement_method IN ('in_person','phone','external')),
  agreement_party TEXT NOT NULL CHECK(length(trim(agreement_party)) BETWEEN 1 AND 200),
  agreement_basis TEXT NOT NULL CHECK(length(trim(agreement_basis)) BETWEEN 1 AND 1000),
  FOREIGN KEY(draft_id,order_id) REFERENCES commercial_drafts(id,order_id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE pricing_commands (
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  command_id TEXT NOT NULL CHECK(length(command_id)=36),
  operation TEXT NOT NULL CHECK(length(operation) BETWEEN 1 AND 80),
  required_permission TEXT NOT NULL CHECK(required_permission IN ('catalog:read','catalog:manage','pricing:read','pricing:write','pricing:override','pricing:accept')),
  payload_digest TEXT NOT NULL CHECK(length(payload_digest)=64),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  completed_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>=completed_at),
  PRIMARY KEY(actor_id,command_id)
) STRICT;
CREATE TABLE pricing_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  order_id TEXT REFERENCES orders(id) ON DELETE RESTRICT,
  entity_id TEXT NOT NULL CHECK(length(entity_id)=36),
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('service-created','service-revised','tax-revised','price-revised','draft-created','line-added','line-updated','line-removed','accepted')),
  previous_version INTEGER CHECK(previous_version IS NULL OR previous_version>=1),
  version INTEGER NOT NULL CHECK(version>=1),
  occurred_at INTEGER NOT NULL,
  changed_fields_json TEXT NOT NULL CHECK(json_valid(changed_fields_json) AND json_type(changed_fields_json)='array')
) STRICT;
CREATE INDEX pricing_events_order_time ON pricing_events(order_id,occurred_at,id);
`;
const pricingGuards = `
CREATE TRIGGER service_catalog_identity BEFORE UPDATE ON service_catalog
WHEN NEW.id IS NOT OLD.id OR NEW.code IS NOT OLD.code OR NEW.created_at IS NOT OLD.created_at
  OR NEW.created_by IS NOT OLD.created_by OR NEW.version<>OLD.version+1
BEGIN SELECT RAISE(ABORT,'CATALOG_IMMUTABLE'); END;
CREATE TRIGGER service_catalog_no_delete BEFORE DELETE ON service_catalog
BEGIN SELECT RAISE(ABORT,'CATALOG_IMMUTABLE'); END;
CREATE TRIGGER service_revision_values BEFORE INSERT ON service_catalog_revisions
WHEN EXISTS(SELECT 1 FROM json_each(NEW.units_json) WHERE type<>'text' OR value NOT IN ('pair','piece'))
  OR (SELECT COUNT(DISTINCT value) FROM json_each(NEW.units_json))<>json_array_length(NEW.units_json)
  OR EXISTS(SELECT 1 FROM json_each(NEW.categories_json) WHERE type<>'text' OR length(trim(value)) NOT BETWEEN 1 AND 80)
  OR (SELECT COUNT(DISTINCT value) FROM json_each(NEW.categories_json))<>json_array_length(NEW.categories_json)
BEGIN SELECT RAISE(ABORT,'CATALOG_APPLICABILITY'); END;
CREATE TRIGGER service_revisions_immutable BEFORE UPDATE ON service_catalog_revisions
BEGIN SELECT RAISE(ABORT,'CATALOG_IMMUTABLE'); END;
CREATE TRIGGER service_revisions_no_delete BEFORE DELETE ON service_catalog_revisions
BEGIN SELECT RAISE(ABORT,'CATALOG_IMMUTABLE'); END;
CREATE TRIGGER tax_versions_immutable BEFORE UPDATE ON tax_configuration_versions
WHEN NEW.id IS NOT OLD.id OR NEW.code IS NOT OLD.code OR NEW.version IS NOT OLD.version
  OR NEW.label IS NOT OLD.label OR NEW.mode IS NOT OLD.mode OR NEW.rate_bps IS NOT OLD.rate_bps
  OR NEW.reason IS NOT OLD.reason OR NEW.active IS NOT OLD.active OR NEW.recorded_at IS NOT OLD.recorded_at
  OR NEW.recorded_by IS NOT OLD.recorded_by OR NOT(OLD.is_current=1 AND NEW.is_current=0)
BEGIN SELECT RAISE(ABORT,'TAX_IMMUTABLE'); END;
CREATE TRIGGER tax_versions_no_delete BEFORE DELETE ON tax_configuration_versions
BEGIN SELECT RAISE(ABORT,'TAX_IMMUTABLE'); END;
CREATE TRIGGER price_versions_immutable BEFORE UPDATE ON service_price_versions
WHEN NEW.id IS NOT OLD.id OR NEW.service_id IS NOT OLD.service_id OR NEW.kind IS NOT OLD.kind OR NEW.unit IS NOT OLD.unit
  OR NEW.version IS NOT OLD.version OR NEW.amount_cents IS NOT OLD.amount_cents OR NEW.basis IS NOT OLD.basis
  OR NEW.currency IS NOT OLD.currency OR NEW.tax_configuration_id IS NOT OLD.tax_configuration_id
  OR NEW.source_note IS NOT OLD.source_note OR NEW.active IS NOT OLD.active OR NEW.recorded_at IS NOT OLD.recorded_at
  OR NEW.recorded_by IS NOT OLD.recorded_by OR NOT(OLD.is_current=1 AND NEW.is_current=0)
BEGIN SELECT RAISE(ABORT,'PRICE_IMMUTABLE'); END;
CREATE TRIGGER price_versions_no_delete BEFORE DELETE ON service_price_versions
BEGIN SELECT RAISE(ABORT,'PRICE_IMMUTABLE'); END;
CREATE TRIGGER commercial_drafts_owner_insert BEFORE INSERT ON commercial_drafts
WHEN (SELECT lifecycle FROM orders WHERE id=NEW.order_id)<>'Registered'
  OR EXISTS(SELECT 1 FROM commercial_acceptances WHERE order_id=NEW.order_id) OR NEW.version<>1
BEGIN SELECT RAISE(ABORT,'COMMERCIAL_ORDER_STATE'); END;
CREATE TRIGGER commercial_drafts_owner_update BEFORE UPDATE ON commercial_drafts
WHEN NEW.id IS NOT OLD.id OR NEW.order_id IS NOT OLD.order_id OR NEW.created_at IS NOT OLD.created_at
  OR NEW.created_by IS NOT OLD.created_by OR NEW.version<>OLD.version+1
  OR (SELECT lifecycle FROM orders WHERE id=OLD.order_id)<>'Registered'
  OR EXISTS(SELECT 1 FROM commercial_acceptances WHERE order_id=OLD.order_id)
BEGIN SELECT RAISE(ABORT,'COMMERCIAL_IMMUTABLE'); END;
CREATE TRIGGER commercial_drafts_no_delete BEFORE DELETE ON commercial_drafts
BEGIN SELECT RAISE(ABORT,'COMMERCIAL_IMMUTABLE'); END;
CREATE TRIGGER commercial_lines_owner_insert BEFORE INSERT ON commercial_lines
WHEN (SELECT lifecycle FROM orders WHERE id=NEW.order_id)<>'Registered'
  OR EXISTS(SELECT 1 FROM commercial_acceptances WHERE order_id=NEW.order_id)
  OR (NEW.price_version_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM service_price_versions p JOIN orders o ON o.id=NEW.order_id
      JOIN order_items i ON i.id=NEW.order_item_id AND i.order_id=o.id
    WHERE p.id=NEW.price_version_id AND p.service_id=NEW.service_id AND p.kind=o.kind AND p.unit=i.unit
      AND p.amount_cents IS NEW.unit_price_cents AND p.basis IS NEW.basis AND p.tax_configuration_id IS NEW.tax_configuration_id))
BEGIN SELECT RAISE(ABORT,'COMMERCIAL_LINE_OWNER'); END;
CREATE TRIGGER commercial_lines_owner_update BEFORE UPDATE ON commercial_lines
WHEN NEW.id IS NOT OLD.id OR NEW.draft_id IS NOT OLD.draft_id OR NEW.order_id IS NOT OLD.order_id
  OR NEW.order_item_id IS NOT OLD.order_item_id OR NEW.service_id IS NOT OLD.service_id
  OR NEW.created_at IS NOT OLD.created_at OR NEW.created_by IS NOT OLD.created_by
  OR (SELECT lifecycle FROM orders WHERE id=OLD.order_id)<>'Registered'
  OR EXISTS(SELECT 1 FROM commercial_acceptances WHERE order_id=OLD.order_id)
  OR (NEW.price_version_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM service_price_versions p JOIN orders o ON o.id=NEW.order_id
      JOIN order_items i ON i.id=NEW.order_item_id AND i.order_id=o.id
    WHERE p.id=NEW.price_version_id AND p.service_id=NEW.service_id AND p.kind=o.kind AND p.unit=i.unit
      AND p.amount_cents IS NEW.unit_price_cents AND p.basis IS NEW.basis AND p.tax_configuration_id IS NEW.tax_configuration_id))
BEGIN SELECT RAISE(ABORT,'COMMERCIAL_LINE_OWNER'); END;
CREATE TRIGGER commercial_lines_no_delete BEFORE DELETE ON commercial_lines
WHEN (SELECT lifecycle FROM orders WHERE id=OLD.order_id)<>'Registered'
  OR EXISTS(SELECT 1 FROM commercial_acceptances WHERE order_id=OLD.order_id)
BEGIN SELECT RAISE(ABORT,'COMMERCIAL_IMMUTABLE'); END;
CREATE TRIGGER commercial_acceptances_owner BEFORE INSERT ON commercial_acceptances
WHEN NOT EXISTS(SELECT 1 FROM commercial_drafts d JOIN orders o ON o.id=d.order_id
  WHERE d.id=NEW.draft_id AND d.order_id=NEW.order_id AND d.version=NEW.draft_version
    AND o.lifecycle='Registered' AND o.version=NEW.order_version)
  OR json_extract(NEW.snapshot_json,'$.schemaVersion') IS NOT 1
  OR json_extract(NEW.snapshot_json,'$.orderId') IS NOT NEW.order_id
  OR json_extract(NEW.snapshot_json,'$.draftId') IS NOT NEW.draft_id
  OR json_extract(NEW.snapshot_json,'$.draftVersion') IS NOT NEW.draft_version
  OR json_extract(NEW.snapshot_json,'$.orderVersion') IS NOT NEW.order_version
  OR json_extract(NEW.snapshot_json,'$.orderNumber') IS NOT (SELECT display_number FROM orders WHERE id=NEW.order_id)
  OR json_type(NEW.snapshot_json,'$.items') IS NOT 'array'
  OR json_array_length(NEW.snapshot_json,'$.items')<>(SELECT COUNT(*) FROM order_items WHERE order_id=NEW.order_id)
  OR json_type(NEW.snapshot_json,'$.lines') IS NOT 'array' OR json_array_length(NEW.snapshot_json,'$.lines')<1
  OR json_array_length(NEW.snapshot_json,'$.lines')<>(SELECT COUNT(*) FROM commercial_lines WHERE draft_id=NEW.draft_id)
  OR json_extract(NEW.snapshot_json,'$.calculation.currency') IS NOT 'EUR'
  OR json_extract(NEW.snapshot_json,'$.calculation.policyVersion') IS NOT 'line-half-up-v1'
  OR json_type(NEW.snapshot_json,'$.calculation.netCents') IS NOT 'integer'
  OR json_type(NEW.snapshot_json,'$.calculation.taxCents') IS NOT 'integer'
  OR json_type(NEW.snapshot_json,'$.calculation.grossCents') IS NOT 'integer'
  OR json_extract(NEW.snapshot_json,'$.calculation.netCents') NOT BETWEEN 0 AND 9007199254740991
  OR json_extract(NEW.snapshot_json,'$.calculation.taxCents') NOT BETWEEN 0 AND 9007199254740991
  OR json_extract(NEW.snapshot_json,'$.calculation.grossCents') NOT BETWEEN 0 AND 9007199254740991
  OR json_extract(NEW.snapshot_json,'$.calculation.netCents')+json_extract(NEW.snapshot_json,'$.calculation.taxCents')<>json_extract(NEW.snapshot_json,'$.calculation.grossCents')
  OR json_extract(NEW.snapshot_json,'$.agreement.confirmed') IS NOT 1
  OR json_extract(NEW.snapshot_json,'$.agreement.method') IS NOT NEW.agreement_method
  OR json_extract(NEW.snapshot_json,'$.agreement.party') IS NOT NEW.agreement_party
  OR json_extract(NEW.snapshot_json,'$.agreement.basis') IS NOT NEW.agreement_basis
  OR json_extract(NEW.snapshot_json,'$.agreement.recordedAt') IS NOT NEW.recorded_at
  OR json_extract(NEW.snapshot_json,'$.agreement.recordedBy') IS NOT NEW.recorded_by
BEGIN SELECT RAISE(ABORT,'COMMERCIAL_ORDER_STATE'); END;
CREATE TRIGGER commercial_acceptances_immutable BEFORE UPDATE ON commercial_acceptances
BEGIN SELECT RAISE(ABORT,'COMMERCIAL_IMMUTABLE'); END;
CREATE TRIGGER commercial_acceptances_no_delete BEFORE DELETE ON commercial_acceptances
BEGIN SELECT RAISE(ABORT,'COMMERCIAL_IMMUTABLE'); END;
CREATE TRIGGER orders_commercial_acceptance BEFORE UPDATE OF lifecycle ON orders
WHEN OLD.lifecycle='Registered' AND NEW.lifecycle='Accepted'
BEGIN
  SELECT RAISE(ABORT,'COMMERCIAL_SNAPSHOT_REQUIRED') WHERE NOT EXISTS(
    SELECT 1 FROM commercial_acceptances a JOIN commercial_drafts d ON d.id=a.draft_id AND d.order_id=a.order_id
    WHERE a.order_id=OLD.id AND a.order_version=OLD.version AND a.draft_version=d.version
      AND a.recorded_by=NEW.updated_by AND a.recorded_at=NEW.updated_at);
  SELECT RAISE(ABORT,'COMMERCIAL_INCOMPLETE') WHERE EXISTS(
    SELECT 1 FROM order_items i WHERE i.order_id=OLD.id AND NOT EXISTS(
      SELECT 1 FROM commercial_lines l WHERE l.order_id=i.order_id AND l.order_item_id=i.id));
  SELECT RAISE(ABORT,'COMMERCIAL_INCOMPLETE') WHERE EXISTS(
    SELECT 1 FROM commercial_lines l JOIN order_items i ON i.id=l.order_item_id AND i.order_id=l.order_id
      JOIN service_catalog s ON s.id=l.service_id
      JOIN service_catalog_revisions r ON r.service_id=l.service_id AND r.version=l.service_version
      LEFT JOIN tax_configuration_versions t ON t.id=l.tax_configuration_id
      LEFT JOIN service_price_versions p ON p.id=l.price_version_id
    WHERE l.order_id=OLD.id AND (l.unit_price_cents IS NULL OR l.basis IS NULL OR l.tax_configuration_id IS NULL
      OR t.id IS NULL OR t.mode<>'vat' OR t.rate_bps IS NULL OR t.active<>1 OR t.is_current<>1
      OR s.version<>l.service_version OR r.status<>'active'
      OR NOT EXISTS(SELECT 1 FROM json_each(r.units_json) WHERE value=i.unit)
      OR (json_array_length(r.categories_json)>0 AND NOT EXISTS(SELECT 1 FROM json_each(r.categories_json) WHERE value=i.category))
      OR (l.source='catalog' AND (p.id IS NULL OR p.active<>1 OR p.is_current<>1))));
END;
CREATE TRIGGER pricing_commands_immutable BEFORE UPDATE ON pricing_commands
BEGIN SELECT RAISE(ABORT,'PRICING_COMMAND_IMMUTABLE'); END;
CREATE TRIGGER pricing_commands_no_delete BEFORE DELETE ON pricing_commands
BEGIN SELECT RAISE(ABORT,'PRICING_COMMAND_IMMUTABLE'); END;
CREATE TRIGGER pricing_events_immutable BEFORE UPDATE ON pricing_events
BEGIN SELECT RAISE(ABORT,'PRICING_EVENT_IMMUTABLE'); END;
CREATE TRIGGER pricing_events_no_delete BEFORE DELETE ON pricing_events
BEGIN SELECT RAISE(ABORT,'PRICING_EVENT_IMMUTABLE'); END;
`;

/** Run only inside the explicit migration transaction with an isolated, temporarily FK-disabled connection. */
export const SERVICES_PRICING_SCHEMA_SQL = `
${dropOrderTriggers}
${revisedOrdersTable}
INSERT INTO orders_next(${orderColumns}) SELECT ${orderColumns} FROM orders;
DROP TABLE orders;
ALTER TABLE orders_next RENAME TO orders;
CREATE INDEX orders_account_time ON orders(account_id,created_at DESC,id DESC);
CREATE INDEX orders_lifecycle_time ON orders(lifecycle,created_at DESC,id DESC);
${pricingTables}
${restoredOrderTriggers}
${pricingGuards}
`;
