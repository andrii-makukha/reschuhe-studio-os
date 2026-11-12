// All numbers belong to this dataset. No employee supplies a serial. Issued tags and facts are permanent.
const serial = 'INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 999999999999)';
const immutable = (table:string) => `
CREATE TRIGGER ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'PICKUP_IMMUTABLE'); END;
CREATE TRIGGER ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'PICKUP_IMMUTABLE'); END;`;

export const pickupTables = ['pickup_tags','pickup_locations','pickup_placements','pickup_handovers','pickup_commands'] as const;
export const PICKUP_SCHEMA_SQL = `
CREATE TABLE pickup_tags (
 id ${serial},
 code TEXT GENERATED ALWAYS AS ('T-'||printf('%06d',id)||'-'||printf('%02d',98-((id%97)*100)%97)) STORED UNIQUE,
 root_id TEXT NOT NULL REFERENCES work_lots(id),
 part INTEGER NOT NULL CHECK(part BETWEEN 0 AND 2),
 UNIQUE(root_id,part)
) STRICT;
CREATE TABLE pickup_locations (
 id ${serial},
 code TEXT GENERATED ALWAYS AS ('P-'||printf('%04d',id)) STORED UNIQUE,
 name TEXT CHECK(name IS NULL OR length(trim(name)) BETWEEN 1 AND 80),
 actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
 created_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX pickup_location_name ON pickup_locations(name COLLATE NOCASE) WHERE name IS NOT NULL;
CREATE TABLE pickup_placements (
 tag_id INTEGER NOT NULL REFERENCES pickup_tags(id),
 version INTEGER NOT NULL CHECK(version>=1),
 location_id INTEGER NOT NULL REFERENCES pickup_locations(id),
 actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
 occurred_at INTEGER NOT NULL,
 source TEXT NOT NULL CHECK(source IN ('place','split')),
 PRIMARY KEY(tag_id,version)
) STRICT;
CREATE TABLE pickup_handovers (
 id ${serial},
 code TEXT GENERATED ALWAYS AS ('H-'||printf('%06d',id)) STORED UNIQUE,
 tag_id INTEGER NOT NULL UNIQUE REFERENCES pickup_tags(id),
 quality_version INTEGER NOT NULL CHECK(quality_version>0),
 placement_version INTEGER,
 quantity INTEGER NOT NULL CHECK(quantity>0),
 recipient TEXT NOT NULL CHECK(length(trim(recipient)) BETWEEN 1 AND 120),
 actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
 occurred_at INTEGER NOT NULL,
 FOREIGN KEY(tag_id,placement_version) REFERENCES pickup_placements(tag_id,version)
) STRICT;
CREATE TABLE pickup_commands (
 actor_id TEXT NOT NULL REFERENCES employee_accounts(id), command_id TEXT NOT NULL CHECK(length(command_id)=36),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64), result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 occurred_at INTEGER NOT NULL, PRIMARY KEY(actor_id,command_id)
) STRICT;
INSERT INTO pickup_tags(root_id,part) SELECT id,0 FROM work_lots WHERE lifecycle='Registered' ORDER BY created_at,id;
INSERT INTO pickup_tags(root_id,part)
 SELECT e.root_id,s.part FROM processing_events e CROSS JOIN (SELECT 1 part UNION ALL SELECT 2) s
 WHERE e.kind='split' ORDER BY e.occurred_at,e.root_id,s.part;
CREATE TRIGGER pickup_registration AFTER INSERT ON work_lots WHEN NEW.lifecycle='Registered' BEGIN
 INSERT INTO pickup_tags(root_id,part) VALUES(NEW.id,0);
END;
CREATE TRIGGER pickup_split AFTER INSERT ON processing_events WHEN NEW.kind='split' BEGIN
 INSERT INTO pickup_tags(root_id,part) VALUES(NEW.root_id,1),(NEW.root_id,2);
 INSERT INTO pickup_placements(tag_id,version,location_id,actor_id,occurred_at,source)
 SELECT child.id,1,p.location_id,NEW.actor_id,NEW.occurred_at,'split'
 FROM pickup_tags child JOIN pickup_tags parent ON parent.root_id=child.root_id AND parent.part=0
 JOIN pickup_placements p ON p.tag_id=parent.id AND p.version=(SELECT max(version) FROM pickup_placements WHERE tag_id=parent.id)
 WHERE child.root_id=NEW.root_id AND child.part IN (1,2);
END;
CREATE TRIGGER pickup_place_guard BEFORE INSERT ON pickup_placements BEGIN
 SELECT RAISE(ABORT,'INVALID_PLACEMENT') WHERE EXISTS(SELECT 1 FROM pickup_handovers WHERE tag_id=NEW.tag_id)
 OR EXISTS(SELECT 1 FROM pickup_tags t JOIN processing_events e ON e.root_id=t.root_id AND e.kind='split' WHERE t.id=NEW.tag_id AND t.part=0)
 OR NEW.version<>1+coalesce((SELECT max(version) FROM pickup_placements WHERE tag_id=NEW.tag_id),0)
 OR EXISTS(SELECT 1 FROM pickup_placements WHERE tag_id=NEW.tag_id AND version=NEW.version-1
  AND (location_id=NEW.location_id OR occurred_at>NEW.occurred_at));
END;
CREATE TRIGGER pickup_issue_guard BEFORE INSERT ON pickup_handovers BEGIN
 SELECT RAISE(ABORT,'INVALID_HANDOVER') WHERE NOT EXISTS(
 SELECT 1 FROM pickup_tags t JOIN work_lots w ON w.id=t.root_id JOIN orders o ON o.id=w.order_id
 JOIN quality_events q ON q.root_id=w.id AND q.part=t.part AND q.version=NEW.quality_version
 LEFT JOIN processing_events split ON split.root_id=w.id AND split.kind='split'
 WHERE t.id=NEW.tag_id AND o.lifecycle='Accepted' AND w.lifecycle='Registered' AND (split.root_id IS NULL)=(t.part=0)
 AND q.kind='qc-pass' AND q.version=(SELECT max(version) FROM quality_events WHERE root_id=w.id AND part=t.part)
 AND q.occurred_at<=NEW.occurred_at AND NEW.quantity=CASE t.part WHEN 0 THEN w.quantity WHEN 1 THEN split.first_qty ELSE split.second_qty END
 AND NEW.placement_version IS (SELECT max(version) FROM pickup_placements WHERE tag_id=t.id)
 AND NOT EXISTS(SELECT 1 FROM pickup_placements WHERE tag_id=t.id AND occurred_at>NEW.occurred_at)
 AND (w.asset_id IS NULL OR EXISTS(SELECT 1 FROM active_asset_visits v WHERE v.work_lot_id=w.id AND v.asset_id=w.asset_id AND v.order_id=w.order_id)));
END;
DROP TRIGGER active_asset_visits_registered_delete;
CREATE TRIGGER active_asset_visits_registered_delete BEFORE DELETE ON active_asset_visits
WHEN (SELECT lifecycle FROM orders WHERE id=OLD.order_id) IN ('Registered','Accepted') AND NOT EXISTS (
 SELECT 1 FROM pickup_handovers h JOIN pickup_tags t ON t.id=h.tag_id
 WHERE t.root_id=OLD.work_lot_id AND t.part=0)
BEGIN SELECT RAISE(ABORT,'ASSET_VISIT_IMMUTABLE'); END;
CREATE TRIGGER pickup_release_asset AFTER INSERT ON pickup_handovers BEGIN
 DELETE FROM active_asset_visits WHERE work_lot_id=(SELECT root_id FROM pickup_tags WHERE id=NEW.tag_id AND part=0);
END;
${pickupTables.map(immutable).join('\n')}
`;
