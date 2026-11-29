import 'server-only';
import type {MailStatus} from '@/document-mail/contract';
import {mailChannels} from '@/document-mail/contract';
import type {MailChannelHealth, MailHealth, MailIssue} from '@/reports/mail-health-contract';
import type {Sqlite} from '../customer-workspace/customer-repository';
import {visibleStatus} from '../document-mail/order-mail';
import {leafSource} from '../processing/leaves';

const ledgers = {document_mail:'document',pickup_mail:'readiness',mailbox_checks:'check'} as const;
const knownOutcome = 'coalesce(m.reviewed_at,m.finished_at,m.created_at)';

// Old failures stay in the history even when the next attempt succeeds.
const outcomes = Object.entries(ledgers).map(([table,kind]) => `
  SELECT o.kind channel,'${kind}' kind,m.state,${knownOutcome} at
  FROM ${table} m JOIN orders o ON o.id=m.order_id
  WHERE m.state IN ('accepted','checkedAccepted','failed','checkedFailed')`).join(' UNION ALL ');

const latestOutcomes = `SELECT channel,
  max(CASE WHEN kind<>'check' AND state IN ('accepted','checkedAccepted') THEN at END) lastAcceptedAt,
  max(CASE WHEN kind<>'check' AND state IN ('failed','checkedFailed') THEN at END) lastFailureAt,
  max(CASE WHEN kind='check' AND state IN ('accepted','checkedAccepted') THEN at END) lastCheckAcceptedAt,
  max(CASE WHEN kind='check' AND state IN ('failed','checkedFailed') THEN at END) lastCheckFailureAt
  FROM (${outcomes}) GROUP BY channel`;

// Every mail ledger defines its own immutable retry chain. Multiple documents or
// different intended recipients of one order can still require independent decisions.
const openAttempts = Object.entries(ledgers).map(([table,kind]) => `
  SELECT m.id,m.order_id orderId,'${kind}' kind,m.state,m.instance,${knownOutcome} at
  FROM ${table} m
  WHERE m.state NOT IN ('accepted','checkedAccepted')
    AND NOT EXISTS (SELECT 1 FROM ${table} retry WHERE retry.previous_id=m.id)`).join(' UNION ALL ');

const issueRows = `WITH candidates AS (
  ${openAttempts}
  UNION ALL
  SELECT 'waiting-'||n.order_id,n.order_id,'readiness',
    CASE WHEN n.queued=1 THEN 'queued' ELSE 'waiting' END,NULL,n.ready_at
  FROM pickup_notice_orders n WHERE n.ready_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pickup_mail m WHERE m.order_id=n.order_id)
)
SELECT c.*, o.kind channel, o.display_number orderNumber FROM candidates c JOIN orders o ON o.id=c.orderId
WHERE c.kind<>'readiness' OR c.state NOT IN ('waiting','queued','failed','checkedFailed')
  OR EXISTS (SELECT 1 ${leafSource} AND o.id=c.orderId AND handover.id IS NULL)
ORDER BY c.at DESC, c.orderId, c.kind, c.id`;

type PendingRow = Omit<MailIssue,'state'> & {state: MailStatus | 'waiting' | 'queued'; instance: string | null};
type Outcome = Pick<MailChannelHealth,'channel'|'lastAcceptedAt'|'lastFailureAt'|'lastCheckAcceptedAt'|'lastCheckFailureAt'>;

function classify(row: PendingRow, instance: string) {
  if (row.state === 'queued') return 'pending';
  if (row.state === 'waiting') return 'waiting';
  const state = visibleStatus(row.state,row.id,row.instance!,instance);
  if (state === 'submitting') return 'pending';
  if (state === 'unknown') return 'uncertain';
  return 'failed';
}

export function readMailHealth(db: Sqlite, instance: string): MailHealth {
  const outcomes = db.prepare<[],Outcome>(latestOutcomes).all();
  const channels: MailChannelHealth[] = mailChannels.map(channel => ({
    channel, failed:0, uncertain:0, pending:0, waiting:0,
    lastAcceptedAt:null, lastFailureAt:null, lastCheckAcceptedAt:null, lastCheckFailureAt:null,
    ...outcomes.find(row=>row.channel===channel),
  }));
  const issues: MailIssue[] = [];
  let issueCount = 0;
  for (const row of db.prepare<[],PendingRow>(issueRows).iterate()) {
    const state = classify(row,instance);
    const channel = channels.find(item=>item.channel===row.channel)!;
    channel[state]++;
    if (state === 'pending') continue;
    issueCount++;
    if (issues.length < 30) {
      const {id,orderId,orderNumber,kind,at} = row;
      issues.push({id,orderId,orderNumber,kind,at,state,channel:row.channel});
    }
  }
  return {channels,issues,issueCount};
}
