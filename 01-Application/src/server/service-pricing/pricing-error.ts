import type { PricingErrorCode } from '@/service-pricing/pricing-contract';
export class PricingError extends Error { constructor(readonly code: PricingErrorCode) { super(code); this.name = 'PricingError'; } }
