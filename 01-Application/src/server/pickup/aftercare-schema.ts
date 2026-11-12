export const aftercareTables = ['aftercare_claims', 'aftercare_decisions', 'return_visits'] as const;

export const AFTERCARE_SCHEMA_SQL = `
CREATE TABLE aftercare_claims (
  id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 999999999999),
  code TEXT GENERATED ALWAYS AS ('RK-' || printf('%06d',id)) STORED UNIQUE,
  handover_id INTEGER NOT NULL REFERENCES pickup_handovers(id),
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 1000),
  opened_by TEXT NOT NULL REFERENCES employee_accounts(id),
  opened_at INTEGER NOT NULL
) STRICT;
CREATE INDEX aftercare_by_handover ON aftercare_claims(handover_id,id DESC);
CREATE TRIGGER aftercare_claim_quantity BEFORE INSERT ON aftercare_claims BEGIN
  SELECT RAISE(ABORT,'INVALID_CLAIM_SCOPE') WHERE NOT EXISTS (
    SELECT 1 FROM pickup_handovers WHERE id=NEW.handover_id AND quantity>=NEW.quantity AND occurred_at<=NEW.opened_at
  );
END;
CREATE TABLE aftercare_decisions (
  claim_id INTEGER PRIMARY KEY REFERENCES aftercare_claims(id),
  outcome TEXT NOT NULL CHECK(length(trim(outcome)) BETWEEN 1 AND 1000),
  decided_by TEXT NOT NULL REFERENCES employee_accounts(id),
  decided_at INTEGER NOT NULL
) STRICT;
CREATE TRIGGER aftercare_decision_time BEFORE INSERT ON aftercare_decisions BEGIN
  SELECT RAISE(ABORT,'INVALID_DECISION_TIME') WHERE NEW.decided_at<(SELECT opened_at FROM aftercare_claims WHERE id=NEW.claim_id)
    OR EXISTS(SELECT 1 FROM return_visits WHERE claim_id=NEW.claim_id AND created_at>NEW.decided_at);
END;
CREATE TABLE return_visits (
  new_tag_id INTEGER PRIMARY KEY REFERENCES pickup_tags(id),
  handover_id INTEGER NOT NULL REFERENCES pickup_handovers(id),
  claim_id INTEGER UNIQUE REFERENCES aftercare_claims(id),
  created_by TEXT NOT NULL REFERENCES employee_accounts(id),
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX return_visits_by_handover ON return_visits(handover_id);
CREATE TRIGGER return_visit_scope BEFORE INSERT ON return_visits BEGIN
  SELECT RAISE(ABORT,'INVALID_RETURN_VISIT') WHERE NOT EXISTS (
    SELECT 1 FROM pickup_handovers h JOIN pickup_tags origin ON origin.id=h.tag_id
    JOIN work_lots old ON old.id=origin.root_id JOIN pickup_tags t ON t.id=NEW.new_tag_id
    JOIN work_lots visit ON visit.id=t.root_id AND visit.asset_id=old.asset_id
    JOIN active_asset_visits a ON a.work_lot_id=visit.id AND a.asset_id=visit.asset_id
    JOIN orders o ON o.id=visit.order_id
    WHERE h.id=NEW.handover_id AND t.part=0 AND origin.part=0 AND visit.order_id<>old.order_id
      AND o.lifecycle='Registered' AND o.registered_by=NEW.created_by AND o.registered_at=NEW.created_at
      AND h.occurred_at<=NEW.created_at
  ) OR (NEW.claim_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM aftercare_claims c LEFT JOIN aftercare_decisions d ON d.claim_id=c.id
    WHERE c.id=NEW.claim_id AND c.handover_id=NEW.handover_id AND c.opened_at<=NEW.created_at AND d.claim_id IS NULL
  ));
END;
${aftercareTables.map(table => `
CREATE TRIGGER ${table}_fixed_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'AFTERCARE_IMMUTABLE'); END;
CREATE TRIGGER ${table}_fixed_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'AFTERCARE_IMMUTABLE'); END;`).join('')}
`;
