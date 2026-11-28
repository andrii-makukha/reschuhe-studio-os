export const orderCardSchema = `
UPDATE application_metadata SET schema_version=34 WHERE singleton=1;
CREATE INDEX customer_card_visit_photos ON visit_photos(order_id,visit_id);
CREATE INDEX customer_card_photo_requests ON photo_request_items(photo_id);
CREATE TABLE customer_order_cards (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
  acceptance_id TEXT NOT NULL REFERENCES commercial_acceptances(id),
  version INTEGER NOT NULL CHECK(version>0), number TEXT NOT NULL UNIQUE,
  locale TEXT NOT NULL CHECK(locale IN ('de','ru')), actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
  issued_at INTEGER NOT NULL, request_hash TEXT NOT NULL, snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
  pdf_layout BLOB NOT NULL CHECK(length(pdf_layout)>0), photo_slots TEXT NOT NULL CHECK(json_valid(photo_slots)),
  pdf_hash TEXT NOT NULL CHECK(length(pdf_hash)=64), UNIQUE(order_id,version)
) STRICT;
CREATE TRIGGER customer_order_card_version BEFORE INSERT ON customer_order_cards
WHEN NEW.version != (SELECT coalesce(max(version),0)+1 FROM customer_order_cards WHERE order_id=NEW.order_id)
  OR NOT EXISTS (SELECT 1 FROM commercial_acceptances WHERE id=NEW.acceptance_id AND order_id=NEW.order_id)
BEGIN SELECT RAISE(ABORT,'INVALID_CARD_VERSION'); END;
CREATE TRIGGER customer_order_card_no_update BEFORE UPDATE ON customer_order_cards BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER customer_order_card_no_delete BEFORE DELETE ON customer_order_cards BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`;
