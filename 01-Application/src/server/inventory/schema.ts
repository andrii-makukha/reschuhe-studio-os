export const inventorySchema = `
UPDATE application_metadata SET schema_version=25 WHERE singleton=1;
CREATE TABLE stock_materials (
 id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
 bottle_ml INTEGER NOT NULL CHECK(bottle_ml BETWEEN 1 AND 100000),
 product_code TEXT UNIQUE, created_by TEXT NOT NULL REFERENCES employee_accounts(id), created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE stock_movements (
 id TEXT PRIMARY KEY, material_id TEXT NOT NULL REFERENCES stock_materials(id),
 version INTEGER NOT NULL CHECK(version>0), delta INTEGER NOT NULL CHECK(delta<>0),
 bottles INTEGER, unit_cents INTEGER, root_id TEXT, part INTEGER, assignment_version INTEGER, pairs INTEGER,
 actor TEXT NOT NULL REFERENCES employee_accounts(id), at INTEGER NOT NULL,
 UNIQUE(material_id,version),
 FOREIGN KEY(root_id,part,assignment_version) REFERENCES processing_events(root_id,part,version),
 CHECK((delta>0 AND bottles IS NOT NULL AND bottles>0 AND unit_cents IS NOT NULL AND unit_cents>=0
    AND root_id IS NULL AND part IS NULL AND assignment_version IS NULL AND pairs IS NULL)
 OR (delta<0 AND bottles IS NULL AND unit_cents IS NULL AND root_id IS NOT NULL AND part IS NOT NULL
    AND assignment_version IS NOT NULL AND pairs IS NOT NULL AND pairs>0))
) STRICT;
CREATE TRIGGER stock_movements_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER stock_movements_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
`;
