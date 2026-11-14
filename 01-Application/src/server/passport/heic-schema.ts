import { PHOTO_SCHEMA_SQL } from './schema';

// Reuse the frozen v14 columns, constraints, index and triggers. The only changed column rule admits HEIC.
const [definition, indexesAndTriggers] = PHOTO_SCHEMA_SQL.split(') STRICT;');
const nextTable = definition!
  .replace('CREATE TABLE visit_photos (', 'CREATE TABLE visit_photos_next (')
  .replace("original_format IN ('jpeg','png','webp')", "original_format IN ('jpeg','png','webp','heic')")
  .replace('REFERENCES visit_photos(id)', 'REFERENCES visit_photos_next(id)');
export const HEIC_PHOTO_SCHEMA_SQL = `${nextTable}) STRICT;
INSERT INTO visit_photos_next SELECT * FROM visit_photos;
DROP TABLE visit_photos;
ALTER TABLE visit_photos_next RENAME TO visit_photos;
${indexesAndTriggers}`;
