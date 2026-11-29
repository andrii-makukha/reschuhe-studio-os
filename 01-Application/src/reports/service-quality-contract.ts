import type { FeedbackSentiment, FeedbackTheme } from '@/feedback/contract';

interface OrderSource {
  id: string;
  orderId: string;
  orderNumber: string;
  occurredAt: number;
}

interface ServiceIdentity {
  serviceId: string;
  nameDe: string;
  nameRu: string;
}

export interface QualityReturn extends OrderSource, ServiceIdentity {
  reason: string;
  instruction: string;
  part: number;
}

export interface QualityService extends ServiceIdentity {
  /** A service line on a lot or split part counts once after its first QC decision. */
  checked: number;
  /** Unique checked lines returned at least once; events counts every actual return. */
  returned: number;
  events: number;
  returns: QualityReturn[];
}

export interface QualityClaim extends OrderSource {
  tag: string;
  reason: string;
  outcome: string | null;
}

export interface QualityReviewGroup {
  theme: FeedbackTheme;
  sentiment: FeedbackSentiment;
  count: number;
}

export interface QualityReview extends OrderSource {
  serviceId: string | null;
  nameDe: string | null;
  nameRu: string | null;
  theme: FeedbackTheme;
  sentiment: FeedbackSentiment;
  comment: string;
}

export interface QualityReport {
  services: QualityService[];
  claims: QualityClaim[];
  claimCount: number;
  reviews: QualityReview[];
  reviewGroups: QualityReviewGroup[];
  reviewCount: number;
}

export type QualitySource = {kind: 'return'; record: QualityReturn} | {kind: 'claim'; record: QualityClaim};
