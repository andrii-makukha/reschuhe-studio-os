export const feedbackSchema = `
UPDATE application_metadata SET schema_version=38 WHERE singleton=1;
CREATE TABLE customer_feedback (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36),
  order_id TEXT NOT NULL REFERENCES orders(id),
  service_id TEXT REFERENCES service_catalog(id),
  theme TEXT NOT NULL CHECK(theme IN ('result','timing','communication','care','other')),
  sentiment TEXT NOT NULL CHECK(sentiment IN ('positive','neutral','negative')),
  comment TEXT NOT NULL CHECK(length(trim(comment)) BETWEEN 1 AND 600),
  recorded_at INTEGER NOT NULL,
  recorded_by TEXT NOT NULL REFERENCES employee_accounts(id)
) STRICT;
CREATE INDEX customer_feedback_order ON customer_feedback(order_id,recorded_at DESC,id DESC);
CREATE INDEX customer_feedback_recorded ON customer_feedback(recorded_at DESC,id DESC);
CREATE TRIGGER customer_feedback_owner BEFORE INSERT ON customer_feedback
WHEN NOT EXISTS(SELECT 1 FROM orders o WHERE o.id=NEW.order_id AND o.lifecycle<>'Draft')
  OR (NEW.service_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM commercial_acceptances a JOIN commercial_lines l ON l.draft_id=a.draft_id AND l.order_id=a.order_id
    WHERE a.order_id=NEW.order_id AND l.service_id=NEW.service_id))
BEGIN SELECT RAISE(ABORT,'INVALID_FEEDBACK_SCOPE'); END;
CREATE TRIGGER customer_feedback_no_update BEFORE UPDATE ON customer_feedback
BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER customer_feedback_no_delete BEFORE DELETE ON customer_feedback
BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
`;
