import type {CustomerKind} from '@/customer-workspace/customer-contract';

export interface MailChannelHealth {
  channel: CustomerKind;
  lastAcceptedAt: number | null;
  lastFailureAt: number | null;
  lastCheckAcceptedAt: number | null;
  lastCheckFailureAt: number | null;
  failed: number;
  uncertain: number;
  pending: number;
  waiting: number;
}
export interface MailIssue {
  id: string;
  orderId: string;
  orderNumber: string;
  channel: CustomerKind;
  kind: 'document' | 'readiness' | 'check';
  state: 'failed' | 'uncertain' | 'waiting';
  at: number;
}
export interface MailHealth {
  channels: MailChannelHealth[];
  issueCount: number;
  issues: MailIssue[];
}
