export const pickupMailSchema = `
UPDATE application_metadata SET schema_version=36 WHERE singleton=1;
CREATE TABLE pickup_notice_orders (
  order_id TEXT NOT NULL PRIMARY KEY REFERENCES orders(id),
  recipient TEXT, locale TEXT NOT NULL DEFAULT 'de' CHECK(locale IN ('de','ru')),
  version INTEGER NOT NULL DEFAULT 0 CHECK(version>=0), actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
  ready_at INTEGER, queued INTEGER NOT NULL DEFAULT 0 CHECK(queued IN (0,1) AND (queued=0 OR ready_at IS NOT NULL))
) STRICT;
CREATE INDEX pickup_notice_pending ON pickup_notice_orders(ready_at) WHERE queued=1;
CREATE TABLE pickup_mail (
  id TEXT NOT NULL PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
  recipient TEXT NOT NULL COLLATE NOCASE, recipient_name TEXT NOT NULL, sender TEXT NOT NULL,
  locale TEXT NOT NULL CHECK(locale IN ('de','ru')), subject TEXT NOT NULL, body_text TEXT NOT NULL,
  automatic INTEGER NOT NULL CHECK(automatic IN (0,1)), counts TEXT NOT NULL, snapshot TEXT NOT NULL CHECK(length(snapshot)=64),
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id), created_at INTEGER NOT NULL, instance TEXT NOT NULL,
  previous_id TEXT REFERENCES pickup_mail(id), state TEXT NOT NULL DEFAULT 'submitting'
    CHECK(state IN ('submitting','accepted','failed','unknown','checkedAccepted','checkedFailed')),
  finished_at INTEGER, reviewer_id TEXT REFERENCES employee_accounts(id), reviewed_at INTEGER
) STRICT;
CREATE INDEX pickup_mail_order ON pickup_mail(order_id,created_at DESC);
CREATE UNIQUE INDEX pickup_mail_first ON pickup_mail(order_id) WHERE previous_id IS NULL;
CREATE UNIQUE INDEX pickup_mail_successor ON pickup_mail(previous_id) WHERE previous_id IS NOT NULL;
CREATE UNIQUE INDEX pickup_mail_accepted ON pickup_mail(order_id) WHERE state IN ('accepted','checkedAccepted');
CREATE TRIGGER pickup_mail_immutable BEFORE UPDATE OF id,order_id,recipient,recipient_name,sender,locale,subject,body_text,automatic,counts,snapshot,actor_id,created_at,instance,previous_id ON pickup_mail
BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER pickup_mail_outcome BEFORE UPDATE ON pickup_mail
WHEN NOT ((OLD.state='submitting' AND NEW.state IN ('accepted','failed','unknown') AND NEW.finished_at IS NOT NULL)
 OR (OLD.state IN ('unknown','submitting') AND NEW.state IN ('checkedAccepted','checkedFailed') AND NEW.reviewer_id IS NOT NULL AND NEW.reviewed_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'INVALID_MAIL_STATE'); END;
CREATE TRIGGER pickup_mail_no_delete BEFORE DELETE ON pickup_mail BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`;
