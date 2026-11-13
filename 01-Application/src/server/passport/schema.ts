export const photoTables = ['visit_photos'] as const;
export const PHOTO_SCHEMA_SQL = `
CREATE TABLE visit_photos (
 id TEXT PRIMARY KEY CHECK(length(id)=36),
 visit_id TEXT NOT NULL, order_id TEXT NOT NULL, asset_id TEXT NOT NULL,
 stage TEXT NOT NULL CHECK(stage IN ('before','defect','after')),
 angle TEXT NOT NULL CHECK(angle IN ('overall','side','sole','detail')),
 caption TEXT NOT NULL CHECK(length(caption)<=300),
 actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
 created_at INTEGER NOT NULL, command_id TEXT NOT NULL CHECK(length(command_id)=36),
 original_hash TEXT NOT NULL CHECK(length(original_hash)=64),
 original_bytes INTEGER NOT NULL CHECK(original_bytes BETWEEN 1 AND 20971520),
 original_format TEXT NOT NULL CHECK(original_format IN ('jpeg','png','webp')),
 display_hash TEXT NOT NULL CHECK(length(display_hash)=64), display_bytes INTEGER NOT NULL CHECK(display_bytes BETWEEN 1 AND 20971520),
 thumb_hash TEXT NOT NULL CHECK(length(thumb_hash)=64), thumb_bytes INTEGER NOT NULL CHECK(thumb_bytes BETWEEN 1 AND 1048576),
 width INTEGER NOT NULL CHECK(width>0), height INTEGER NOT NULL CHECK(height>0),
 replaces TEXT UNIQUE REFERENCES visit_photos(id),
 reason TEXT NOT NULL CHECK(length(reason)<=300 AND ((replaces IS NULL AND reason='') OR (replaces IS NOT NULL AND length(trim(reason))>0))),
 UNIQUE(actor_id,command_id), UNIQUE(visit_id,stage,angle,original_hash),
 FOREIGN KEY(visit_id,order_id,asset_id) REFERENCES work_lots(id,order_id,asset_id)
) STRICT;
CREATE INDEX photos_in_visit ON visit_photos(visit_id,created_at DESC,id DESC);
CREATE TRIGGER visit_photo_replacement BEFORE INSERT ON visit_photos WHEN NEW.replaces IS NOT NULL BEGIN
 SELECT RAISE(ABORT,'INVALID_REPLACEMENT') WHERE NOT EXISTS (
  SELECT 1 FROM visit_photos p WHERE p.id=NEW.replaces AND p.visit_id=NEW.visit_id AND p.stage=NEW.stage AND p.angle=NEW.angle);
END;
CREATE TRIGGER visit_photo_no_update BEFORE UPDATE ON visit_photos BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER visit_photo_no_delete BEFORE DELETE ON visit_photos BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`;
