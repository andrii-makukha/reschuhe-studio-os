// Schema 28 keeps receipts, service usage and physical counts in one ordered material ledger.
export const countSchema = `
UPDATE application_metadata SET schema_version=28 WHERE singleton=1;
CREATE TABLE stock_movements_next (
 id TEXT PRIMARY KEY, material_id TEXT NOT NULL REFERENCES stock_materials(id),
 version INTEGER NOT NULL CHECK(version>0), delta INTEGER NOT NULL,
 bottles INTEGER, unit_cents INTEGER, root_id TEXT, part INTEGER, assignment_version INTEGER, pairs INTEGER,
 actor TEXT NOT NULL REFERENCES employee_accounts(id), at INTEGER NOT NULL,
 count_reason TEXT, count_note TEXT, counted INTEGER,
 UNIQUE(material_id,version),
 FOREIGN KEY(root_id,part,assignment_version) REFERENCES processing_events(root_id,part,version),
 CHECK(
  (count_reason IS NULL AND count_note IS NULL AND counted IS NULL AND (
    (delta>0 AND bottles IS NOT NULL AND bottles>0 AND unit_cents IS NOT NULL AND unit_cents>=0
     AND root_id IS NULL AND part IS NULL AND assignment_version IS NULL AND pairs IS NULL)
    OR (delta<0 AND bottles IS NULL AND unit_cents IS NULL AND root_id IS NOT NULL AND part IS NOT NULL
     AND assignment_version IS NOT NULL AND pairs IS NOT NULL AND pairs>0)))
  OR (count_reason IS NOT NULL AND counted IS NOT NULL AND counted>=0 AND counted-delta>=0
     AND bottles IS NULL AND unit_cents IS NULL AND root_id IS NULL AND part IS NULL AND assignment_version IS NULL AND pairs IS NULL
     AND ((delta=0 AND count_reason='matched' AND count_note IS NULL)
       OR (count_note IS NOT NULL AND length(trim(count_note)) BETWEEN 1 AND 400 AND
          ((delta<0 AND count_reason IN ('shortage','damage')) OR (delta>0 AND count_reason IN ('return','surplus'))))))
 )
) STRICT;
INSERT INTO stock_movements_next(id,material_id,version,delta,bottles,unit_cents,root_id,part,assignment_version,pairs,actor,at)
 SELECT id,material_id,version,delta,bottles,unit_cents,root_id,part,assignment_version,pairs,actor,at FROM stock_movements;
DROP TABLE stock_movements;
ALTER TABLE stock_movements_next RENAME TO stock_movements;
CREATE TRIGGER stock_movements_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER stock_movements_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE INDEX stock_latest_count ON stock_movements(material_id,version DESC) WHERE count_reason IS NOT NULL;
`;
