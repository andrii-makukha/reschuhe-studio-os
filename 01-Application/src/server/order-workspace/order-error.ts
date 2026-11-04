import type { OrderErrorCode } from '@/order-workspace/order-contract';
export class OrderError extends Error {
 readonly code: OrderErrorCode;
 constructor(code: OrderErrorCode) { super(code); this.name = 'OrderError'; this.code = code; }
}
