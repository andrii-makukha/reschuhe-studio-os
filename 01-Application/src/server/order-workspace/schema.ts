/** Pure version-three DDL. Importing this module never opens or migrates a database. */
export const ORDER_WORKSPACE_SCHEMA_SQL = `
CREATE TABLE orders (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('B2C','B2B')),
  lifecycle TEXT NOT NULL CHECK(lifecycle IN ('Draft','Registered','HandedOver')),
  display_number TEXT UNIQUE,
  version INTEGER NOT NULL CHECK(version>=1),
  contact_id TEXT,
  unit_id TEXT,
  notes TEXT CHECK(notes IS NULL OR length(notes) BETWEEN 1 AND 2000),
  customer_snapshot_json TEXT CHECK(customer_snapshot_json IS NULL OR (json_valid(customer_snapshot_json) AND json_type(customer_snapshot_json)='object')),
  contact_snapshot_json TEXT CHECK(contact_snapshot_json IS NULL OR (json_valid(contact_snapshot_json) AND json_type(contact_snapshot_json)='object')),
  unit_snapshot_json TEXT CHECK(unit_snapshot_json IS NULL OR (json_valid(unit_snapshot_json) AND json_type(unit_snapshot_json)='object')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  registered_at INTEGER,
  created_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  updated_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  registered_by TEXT REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  UNIQUE(account_id,id),
  UNIQUE(id,account_id,kind),
  FOREIGN KEY(account_id,kind) REFERENCES customer_accounts(id,kind) ON DELETE RESTRICT,
  FOREIGN KEY(account_id,contact_id) REFERENCES organization_contacts(organization_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(account_id,unit_id) REFERENCES organization_units(organization_id,id) ON DELETE RESTRICT,
  CHECK(kind='B2B' OR (contact_id IS NULL AND unit_id IS NULL)),
  CHECK((lifecycle='Draft' AND display_number IS NULL AND registered_at IS NULL AND registered_by IS NULL
    AND customer_snapshot_json IS NULL AND contact_snapshot_json IS NULL AND unit_snapshot_json IS NULL)
    OR (lifecycle IN ('Registered','HandedOver') AND display_number IS NOT NULL AND registered_at IS NOT NULL
    AND registered_by IS NOT NULL AND customer_snapshot_json IS NOT NULL
    AND (contact_id IS NULL)=(contact_snapshot_json IS NULL) AND (unit_id IS NULL)=(unit_snapshot_json IS NULL))),
  CHECK(display_number IS NULL OR (CAST(substr(display_number,4,4) AS INTEGER) BETWEEN 1 AND 9999
    AND CAST(substr(display_number,11) AS INTEGER)>0
    AND display_number='RS-' || printf('%04d',CAST(substr(display_number,4,4) AS INTEGER)) || '-'
      || CASE kind WHEN 'B2C' THEN 'C' ELSE 'B' END || '-' || printf('%04d',CAST(substr(display_number,11) AS INTEGER))))
) STRICT;
CREATE INDEX orders_account_time ON orders(account_id,created_at DESC,id DESC);
CREATE INDEX orders_lifecycle_time ON orders(lifecycle,created_at DESC,id DESC);
CREATE TABLE assets (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('B2C','B2B')),
  display_number TEXT NOT NULL UNIQUE,
  version INTEGER NOT NULL CHECK(version>=1),
  unit TEXT NOT NULL CHECK(unit IN ('pair','piece')),
  category TEXT NOT NULL CHECK(length(trim(category)) BETWEEN 1 AND 80),
  description TEXT NOT NULL CHECK(length(trim(description)) BETWEEN 1 AND 500),
  brand TEXT CHECK(brand IS NULL OR length(brand) BETWEEN 1 AND 200),
  model TEXT CHECK(model IS NULL OR length(model) BETWEEN 1 AND 200),
  size TEXT CHECK(size IS NULL OR length(size) BETWEEN 1 AND 200),
  color TEXT CHECK(color IS NULL OR length(color) BETWEEN 1 AND 200),
  material TEXT CHECK(material IS NULL OR length(material) BETWEEN 1 AND 200),
  identifying_marks TEXT CHECK(identifying_marks IS NULL OR length(identifying_marks) BETWEEN 1 AND 200),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  updated_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  UNIQUE(account_id,id),
  FOREIGN KEY(account_id,kind) REFERENCES customer_accounts(id,kind) ON DELETE RESTRICT,
  CHECK(CAST(substr(display_number,4) AS INTEGER)>0
    AND display_number='AS-' || printf('%06d',CAST(substr(display_number,4) AS INTEGER)))
) STRICT;
CREATE INDEX assets_account_number ON assets(account_id,display_number,id);
CREATE TABLE order_items (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 100),
  mode TEXT NOT NULL CHECK(mode IN ('new','existing','group')),
  unit TEXT NOT NULL CHECK(unit IN ('pair','piece')),
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 10000),
  asset_id TEXT REFERENCES assets(id) ON DELETE RESTRICT,
  identity_confirmed INTEGER NOT NULL CHECK(identity_confirmed IN (0,1)),
  category TEXT NOT NULL CHECK(length(trim(category)) BETWEEN 1 AND 80),
  description TEXT NOT NULL CHECK(length(trim(description)) BETWEEN 1 AND 500),
  brand TEXT CHECK(brand IS NULL OR length(brand) BETWEEN 1 AND 200),
  model TEXT CHECK(model IS NULL OR length(model) BETWEEN 1 AND 200),
  size TEXT CHECK(size IS NULL OR length(size) BETWEEN 1 AND 200),
  color TEXT CHECK(color IS NULL OR length(color) BETWEEN 1 AND 200),
  material TEXT CHECK(material IS NULL OR length(material) BETWEEN 1 AND 200),
  identifying_marks TEXT CHECK(identifying_marks IS NULL OR length(identifying_marks) BETWEEN 1 AND 200),
  condition_note TEXT CHECK(condition_note IS NULL OR length(condition_note) BETWEEN 1 AND 2000),
  observations TEXT CHECK(observations IS NULL OR length(observations) BETWEEN 1 AND 2000),
  due_date TEXT CHECK(due_date IS NULL OR (due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(due_date,'+0 days') IS due_date)),
  version INTEGER NOT NULL CHECK(version>=1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(order_id,id),
  UNIQUE(order_id,position),
  UNIQUE(order_id,asset_id),
  CHECK((mode='group' AND asset_id IS NULL AND identity_confirmed=0)
    OR (mode='new' AND quantity=1 AND identity_confirmed=0)
    OR (mode='existing' AND quantity=1 AND asset_id IS NOT NULL))
) STRICT;
CREATE INDEX order_items_order_position ON order_items(order_id,position,id);
CREATE TABLE work_lots (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  order_item_id TEXT NOT NULL UNIQUE,
  asset_id TEXT REFERENCES assets(id) ON DELETE RESTRICT,
  mode TEXT NOT NULL CHECK(mode IN ('individual','group')),
  unit TEXT NOT NULL CHECK(unit IN ('pair','piece')),
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 10000),
  lifecycle TEXT NOT NULL CHECK(lifecycle IN ('Registered','HandedOver')),
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  UNIQUE(order_id,id),
  UNIQUE(id,order_id,asset_id),
  FOREIGN KEY(order_id,order_item_id) REFERENCES order_items(order_id,id) ON DELETE RESTRICT,
  CHECK((mode='individual' AND quantity=1 AND asset_id IS NOT NULL) OR (mode='group' AND asset_id IS NULL))
) STRICT;
CREATE INDEX work_lots_asset_time ON work_lots(asset_id,created_at,id);
CREATE TABLE active_asset_visits (
  asset_id TEXT PRIMARY KEY NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  work_lot_id TEXT NOT NULL UNIQUE,
  started_at INTEGER NOT NULL,
  FOREIGN KEY(work_lot_id,order_id,asset_id) REFERENCES work_lots(id,order_id,asset_id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE order_number_counters (
  scope TEXT PRIMARY KEY NOT NULL,
  next_value INTEGER NOT NULL CHECK(next_value BETWEEN 1 AND 9007199254740991),
  CHECK(scope='asset' OR (substr(scope,1,6)='order:' AND length(scope)=12
    AND substr(scope,7,4) GLOB '[0-9][0-9][0-9][0-9]' AND CAST(substr(scope,7,4) AS INTEGER) BETWEEN 1 AND 9999
    AND substr(scope,11,1)=':' AND substr(scope,12,1) IN ('C','B')))
) STRICT;
INSERT INTO order_number_counters(scope,next_value) VALUES('asset',1);
CREATE TABLE order_commands (
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  command_id TEXT NOT NULL CHECK(length(command_id) BETWEEN 8 AND 128),
  operation TEXT NOT NULL CHECK(length(operation) BETWEEN 1 AND 80),
  payload_digest TEXT NOT NULL CHECK(length(payload_digest)=64),
  result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  completed_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>=completed_at),
  PRIMARY KEY(actor_id,command_id)
) STRICT;
CREATE TABLE order_events (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('draft-created','draft-updated','item-added','item-updated','item-removed','registered')),
  entity_id TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  previous_version INTEGER CHECK(previous_version IS NULL OR previous_version>=1),
  version INTEGER NOT NULL CHECK(version>=1),
  changed_fields_json TEXT NOT NULL CHECK(json_valid(changed_fields_json) AND json_type(changed_fields_json)='array')
) STRICT;
CREATE INDEX order_events_order_time ON order_events(order_id,occurred_at,id);
CREATE TRIGGER orders_registered_insert BEFORE INSERT ON orders WHEN NEW.lifecycle='Registered'
BEGIN SELECT RAISE(ABORT,'ORDER_REQUIRES_DRAFT'); END;
CREATE TRIGGER orders_immutable BEFORE UPDATE ON orders
WHEN NEW.id IS NOT OLD.id OR NEW.account_id IS NOT OLD.account_id OR NEW.kind IS NOT OLD.kind
  OR NEW.created_at IS NOT OLD.created_at OR NEW.created_by IS NOT OLD.created_by OR OLD.lifecycle<>'Draft'
  OR NEW.lifecycle NOT IN ('Draft','Registered')
BEGIN SELECT RAISE(ABORT,'ORDER_IMMUTABLE'); END;
CREATE TRIGGER orders_registered_delete BEFORE DELETE ON orders WHEN OLD.lifecycle<>'Draft'
BEGIN SELECT RAISE(ABORT,'ORDER_IMMUTABLE'); END;
CREATE TRIGGER assets_identity_immutable BEFORE UPDATE ON assets
WHEN NEW.id IS NOT OLD.id OR NEW.account_id IS NOT OLD.account_id OR NEW.kind IS NOT OLD.kind
  OR NEW.display_number IS NOT OLD.display_number OR NEW.unit IS NOT OLD.unit
  OR NEW.created_at IS NOT OLD.created_at OR NEW.created_by IS NOT OLD.created_by
BEGIN SELECT RAISE(ABORT,'ASSET_IMMUTABLE'); END;
CREATE TRIGGER order_items_owner_insert BEFORE INSERT ON order_items
WHEN (SELECT lifecycle FROM orders WHERE id=NEW.order_id)='Registered'
  OR (NEW.asset_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM assets a JOIN orders o ON o.id=NEW.order_id
    WHERE a.id=NEW.asset_id AND a.account_id=o.account_id AND a.kind=o.kind AND a.unit=NEW.unit))
BEGIN SELECT RAISE(ABORT,'ORDER_ITEM_OWNER'); END;
CREATE TRIGGER order_items_owner_update BEFORE UPDATE ON order_items
WHEN NEW.id IS NOT OLD.id OR NEW.order_id IS NOT OLD.order_id OR NEW.created_at IS NOT OLD.created_at
  OR (SELECT lifecycle FROM orders WHERE id=OLD.order_id)<>'Draft'
  OR (NEW.asset_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM assets a JOIN orders o ON o.id=NEW.order_id
    WHERE a.id=NEW.asset_id AND a.account_id=o.account_id AND a.kind=o.kind AND a.unit=NEW.unit))
BEGIN SELECT RAISE(ABORT,'ORDER_ITEM_OWNER'); END;
CREATE TRIGGER order_items_registered_delete BEFORE DELETE ON order_items
WHEN (SELECT lifecycle FROM orders WHERE id=OLD.order_id)<>'Draft'
BEGIN SELECT RAISE(ABORT,'ORDER_IMMUTABLE'); END;
CREATE TRIGGER work_lots_consistent_insert BEFORE INSERT ON work_lots
WHEN NOT EXISTS(SELECT 1 FROM order_items i JOIN orders o ON o.id=i.order_id
  WHERE i.id=NEW.order_item_id AND i.order_id=NEW.order_id AND i.unit=NEW.unit AND i.quantity=NEW.quantity
    AND i.asset_id IS NEW.asset_id AND (CASE i.mode WHEN 'group' THEN 'group' ELSE 'individual' END)=NEW.mode
    AND ((o.lifecycle='Draft' AND NEW.lifecycle='Registered') OR (o.lifecycle='HandedOver' AND NEW.lifecycle='HandedOver')))
BEGIN SELECT RAISE(ABORT,'ORDER_LOT_COMPOSITION'); END;
CREATE TRIGGER work_lots_immutable BEFORE UPDATE ON work_lots
BEGIN SELECT RAISE(ABORT,'ORDER_IMMUTABLE'); END;
CREATE TRIGGER work_lots_registered_delete BEFORE DELETE ON work_lots
WHEN (SELECT lifecycle FROM orders WHERE id=OLD.order_id)<>'Draft'
BEGIN SELECT RAISE(ABORT,'ORDER_IMMUTABLE'); END;
CREATE TRIGGER active_asset_visits_consistent BEFORE INSERT ON active_asset_visits
WHEN NOT EXISTS(SELECT 1 FROM work_lots w JOIN orders o ON o.id=w.order_id
  WHERE w.id=NEW.work_lot_id AND w.order_id=NEW.order_id AND w.asset_id=NEW.asset_id
    AND w.lifecycle='Registered' AND o.lifecycle IN ('Draft','Registered'))
BEGIN SELECT RAISE(ABORT,'ASSET_VISIT_OWNER'); END;
CREATE TRIGGER active_asset_visits_immutable BEFORE UPDATE ON active_asset_visits
BEGIN SELECT RAISE(ABORT,'ASSET_VISIT_IMMUTABLE'); END;
CREATE TRIGGER active_asset_visits_registered_delete BEFORE DELETE ON active_asset_visits
WHEN (SELECT lifecycle FROM orders WHERE id=OLD.order_id)='Registered'
BEGIN SELECT RAISE(ABORT,'ASSET_VISIT_IMMUTABLE'); END;
CREATE TRIGGER orders_registration_composition BEFORE UPDATE OF lifecycle ON orders
WHEN OLD.lifecycle='Draft' AND NEW.lifecycle='Registered'
BEGIN
  SELECT RAISE(ABORT,'ORDER_EMPTY') WHERE NOT EXISTS(SELECT 1 FROM order_items WHERE order_id=NEW.id);
  SELECT RAISE(ABORT,'ORDER_LOT_COMPOSITION') WHERE EXISTS(
    SELECT 1 FROM order_items i LEFT JOIN work_lots w ON w.order_item_id=i.id AND w.order_id=i.order_id
      LEFT JOIN active_asset_visits v ON v.asset_id=i.asset_id AND v.work_lot_id=w.id AND v.order_id=i.order_id
    WHERE i.order_id=NEW.id AND (w.id IS NULL OR w.quantity<>i.quantity OR w.unit<>i.unit
      OR w.asset_id IS NOT i.asset_id OR w.lifecycle<>'Registered'
      OR (i.mode<>'group' AND (i.asset_id IS NULL OR v.asset_id IS NULL))
      OR (i.mode='existing' AND i.identity_confirmed<>1)));
END;
CREATE TRIGGER order_events_owner BEFORE INSERT ON order_events
WHEN (NEW.event_type IN ('draft-created','draft-updated','registered') AND NEW.entity_id<>NEW.order_id)
  OR (NEW.event_type IN ('item-added','item-updated') AND NOT EXISTS(SELECT 1 FROM order_items i WHERE i.id=NEW.entity_id AND i.order_id=NEW.order_id))
BEGIN SELECT RAISE(ABORT,'ORDER_EVENT_OWNER'); END;
`;
