import type { OrderReview, IntakeShelves } from '../../src/order-workspace/order-contract';

export function reviewedShelves(review: OrderReview, code = 'P-0001'): IntakeShelves {
  return Object.fromEntries(review.order.items.map(item => [item.id, code]));
}
