import type { CustomerErrorCode } from '@/customer-workspace/customer-contract';
export class CustomerError extends Error {
  constructor(readonly code: CustomerErrorCode) { super(code); this.name = 'CustomerError'; }
}
