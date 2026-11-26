// FIFO coordinates for receipts and withdrawals are in hundredths of a ml.
// Each side advances independently. A stock count can consume an old layer or add an unpriced layer.
export const costTables = ['labor_rates','treatment_rate_refs','stock_cost_ranges','closed_order_costs'] as const;

export const costSchema = `
UPDATE application_metadata SET schema_version=30 WHERE singleton=1;
CREATE TABLE labor_rates (
 id TEXT PRIMARY KEY, worker_id TEXT NOT NULL REFERENCES employee_accounts(id),
 version INTEGER NOT NULL CHECK(version>0), hourly_cents INTEGER NOT NULL CHECK(hourly_cents BETWEEN 1 AND 1000000),
 starts_at INTEGER NOT NULL, actor_id TEXT NOT NULL REFERENCES employee_accounts(id), UNIQUE(worker_id,version)
) STRICT;
CREATE TABLE treatment_rate_refs (
 root_id TEXT NOT NULL, part INTEGER NOT NULL, line_id TEXT NOT NULL, version INTEGER NOT NULL,
 rate_id TEXT REFERENCES labor_rates(id), PRIMARY KEY(root_id,part,line_id,version),
 FOREIGN KEY(root_id,part,line_id,version) REFERENCES treatment_events(root_id,part,line_id,version)
) STRICT;
CREATE TRIGGER capture_treatment_rate AFTER INSERT ON treatment_events WHEN NEW.kind IN ('start','resume') BEGIN
 INSERT INTO treatment_rate_refs VALUES(NEW.root_id,NEW.part,NEW.line_id,NEW.version,(
  SELECT id FROM labor_rates WHERE worker_id=NEW.worker_id AND starts_at<=NEW.occurred_at ORDER BY version DESC LIMIT 1));
END;
CREATE TABLE stock_cost_ranges (
 movement_id TEXT PRIMARY KEY REFERENCES stock_movements(id), material_id TEXT NOT NULL REFERENCES stock_materials(id),
 incoming INTEGER NOT NULL CHECK(incoming IN (0,1)), start_qty INTEGER NOT NULL CHECK(start_qty>=0),
 end_qty INTEGER NOT NULL CHECK(end_qty>start_qty), UNIQUE(material_id,incoming,end_qty)
) STRICT;
INSERT INTO stock_cost_ranges(movement_id,material_id,incoming,start_qty,end_qty)
 SELECT id,material_id,delta>0,end_qty-abs(delta),end_qty FROM (
  SELECT id,material_id,delta,sum(abs(delta)) OVER (PARTITION BY material_id,(delta>0) ORDER BY version ROWS UNBOUNDED PRECEDING) end_qty
  FROM stock_movements WHERE delta<>0);
CREATE TRIGGER capture_stock_cost_range AFTER INSERT ON stock_movements WHEN NEW.delta<>0 BEGIN
 INSERT INTO stock_cost_ranges SELECT NEW.id,NEW.material_id,(NEW.delta>0),start_qty,start_qty+abs(NEW.delta)
 FROM (SELECT coalesce(max(end_qty),0) start_qty FROM stock_cost_ranges WHERE material_id=NEW.material_id AND incoming=(NEW.delta>0));
END;
CREATE TABLE closed_order_costs (
 order_id TEXT PRIMARY KEY REFERENCES orders(id), closed_at INTEGER NOT NULL,
 snapshot TEXT NOT NULL CHECK(json_valid(snapshot))
) STRICT;
` + costTables.map(table => `
CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`).join('');
