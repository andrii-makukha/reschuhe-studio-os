export const workReviewSchema = `
UPDATE application_metadata SET schema_version=19 WHERE singleton=1;
CREATE TABLE work_reviews (
 id INTEGER PRIMARY KEY,
 root_id TEXT NOT NULL, part INTEGER NOT NULL, line_id TEXT NOT NULL, pause_version INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('stopped','await-client','release')),
 actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
 occurred_at INTEGER NOT NULL, note TEXT NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 400),
 command_id TEXT NOT NULL, fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 FOREIGN KEY(root_id,part,line_id,pause_version) REFERENCES treatment_events(root_id,part,line_id,version),
 UNIQUE(root_id,part,line_id,pause_version,kind), UNIQUE(actor_id,command_id)
) STRICT;
CREATE INDEX work_review_lot ON work_reviews(root_id,part,id DESC);
CREATE TRIGGER work_reviews_no_edit BEFORE UPDATE ON work_reviews BEGIN SELECT RAISE(ABORT,'IMMUTABLE_REVIEW'); END;
CREATE TRIGGER work_reviews_no_delete BEFORE DELETE ON work_reviews BEGIN SELECT RAISE(ABORT,'IMMUTABLE_REVIEW'); END;
CREATE TRIGGER work_review_blocks_treatment BEFORE INSERT ON treatment_events
WHEN (SELECT kind FROM work_reviews WHERE root_id=NEW.root_id AND part=NEW.part ORDER BY id DESC LIMIT 1) IN ('stopped','await-client')
BEGIN SELECT RAISE(ABORT,'REVIEW_REQUIRED'); END;
`;
