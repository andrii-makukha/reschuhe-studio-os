import 'server-only';
import type { DirectOrderCost, OrderCost, OverheadBasis, OverheadPolicy, OverheadShare } from '@/costing/contract';
import { roundHalfUp } from '@/service-pricing/money-calculation';
import { one, run, type Sqlite } from '../customer-workspace/customer-repository';
import { fail, keys, uuid, type Input } from '../processing/lot-request';

export function currentOverheadPolicy(db: Sqlite): OverheadPolicy | null {
  return one<OverheadPolicy>(db, `SELECT version, budget_cents AS budgetCents,
    capacity_hundredths AS capacityHundredths, starts_at AS since
    FROM overhead_policies ORDER BY version DESC LIMIT 1`) ?? null;
}

export function setOverheadPolicy(db: Sqlite, actor: string, now: number, input: Input) {
  keys(input, ['action', 'commandId', 'expectedVersion', 'budgetCents', 'capacityHundredths']);
  const { commandId, expectedVersion, budgetCents, capacityHundredths } = input;
  if (typeof commandId !== 'string' || !uuid.test(commandId) ||
      typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 ||
      typeof budgetCents !== 'number' || !Number.isSafeInteger(budgetCents) || budgetCents < 0 || budgetCents > 100_000_000 ||
      typeof capacityHundredths !== 'number' || !Number.isSafeInteger(capacityHundredths) || capacityHundredths < 1 || capacityHundredths > 1_000_000) {
    return fail('INVALID_INPUT');
  }

  const version = expectedVersion + 1;
  const previous = one<OverheadBasis & { actor: string }>(db, `SELECT version, budget_cents AS budgetCents,
    capacity_hundredths AS capacityHundredths, actor_id AS actor FROM overhead_policies WHERE id=?`, commandId);
  if (previous) {
    if (previous.version !== version || previous.actor !== actor || previous.budgetCents !== budgetCents ||
        previous.capacityHundredths !== capacityHundredths) return fail('CONFLICT');
  } else {
    const current = currentOverheadPolicy(db);
    if ((current?.version ?? 0) !== expectedVersion) return fail('CONFLICT');
    if (current && current.since > now) return fail('CLOCK_CONFLICT');
    run(db, `INSERT INTO overhead_policies(id,version,budget_cents,capacity_hundredths,starts_at,actor_id)
      VALUES(?,?,?,?,?,?)`, commandId, version, budgetCents, capacityHundredths, now, actor);
  }
  return { action: input.action, commandId, version };
}

export function addOverheadTime(shares: OverheadShare[], policy: OverheadBasis, workMs: number) {
  const share = shares.find(entry => entry.version === policy.version);
  if (share) share.workMs += workMs;
  else shares.push({ ...policy, workMs, cents: 0 });
}

// Rounded cumulative amounts conserve each policy's order total when it spans several services or phases.
export function allocateOverhead(rows: { overheadShares: OverheadShare[] }[]) {
  const elapsedByVersion = new Map<number, bigint>();
  for (const row of rows) {
    row.overheadShares.sort((a, b) => a.version - b.version);
    for (const share of row.overheadShares) {
      const elapsed = elapsedByVersion.get(share.version) ?? 0n;
      const end = elapsed + BigInt(share.workMs);
      const duration = BigInt(share.capacityHundredths) * 36_000n;
      const budget = BigInt(share.budgetCents);
      const cents = Number(roundHalfUp(end * budget, duration) - roundHalfUp(elapsed * budget, duration));
      if (!Number.isSafeInteger(cents)) throw Error('COST_OUT_OF_RANGE');
      share.cents = cents;
      elapsedByVersion.set(share.version, end);
    }
  }
}

export function readCostSnapshot(snapshot: string): OrderCost {
  const saved: DirectOrderCost | OrderCost = JSON.parse(snapshot);
  if ('fullCents' in saved) return saved;
  // Version 30 stored direct costs only. Preserve those figures and the original snapshot bytes.
  return { ...saved, legacyDirectOnly: true, fullCents: null, overheadCents: null,
    lines: saved.lines.map(row => ({ ...row, missingOverheadMs: row.workMs, overheadCents: null, fullCents: null, overheadShares: [] })) };
}
