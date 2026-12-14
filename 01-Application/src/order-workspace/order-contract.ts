import type {VisitDefect} from './defect-location';
import { validShelfChoice } from '@/pickup/reception-shelves';
import type { CustomerAddress, CustomerKind, CustomerPage } from '@/customer-workspace/customer-contract';
import type { AccessErrorCode } from '@/staff-access/access-contract';

/** Development defaults awaiting owner review; registration is not commercial acceptance. */
export const ORDER_MAX_ITEMS = 100;
export const ORDER_MAX_QUANTITY = 10_000;
export const ORDER_PAGE_LIMIT = 20;
export const ORDER_MAX_PAGE_LIMIT = 50;
export const ORDER_MAX_OFFSET = 10_000;
export const ORDER_COMMAND_REPLAY_MS = 365 * 24 * 60 * 60_000;
export const ORDER_FIELD_LIMITS = Object.freeze({ category: 80, description: 500, attribute: 200, notes: 2_000, query: 160 });
export type OrderLifecycle = 'Draft' | 'Registered' | 'Accepted' | 'HandedOver';
/** F65.1: a cancelled intake is a draft whose pairs were all removed; it has no number, tag or document and is listed only under its own filter.
 * Adding a pair to it in the order workspace makes it an ordinary draft again. */
export type OrderListFilter = 'all' | OrderLifecycle | 'CancelledIntake';
export type OrderItemMode = 'new' | 'existing' | 'group';
export type OrderUnit = 'pair' | 'piece';
export interface OrderPaginationInput { readonly limit?: number; readonly offset?: number }
export interface OrderCustomerReference {
 readonly id: string; readonly kind: CustomerKind; readonly number: string; readonly displayName: string;
 readonly status: 'active' | 'archived'; readonly version: number;
}
export interface OrderCustomerSnapshot {
 readonly id: string; readonly kind: CustomerKind; readonly number: string; readonly displayName: string;
 readonly phone: string | null; readonly email: string | null; readonly address: CustomerAddress | null; readonly version: number;
}
export interface OrderContactSnapshot { readonly id: string; readonly displayName: string; readonly roleLabel: string | null; readonly phone: string | null; readonly email: string | null; readonly version: number }
export interface OrderUnitSnapshot { readonly id: string; readonly name: string; readonly parentId: string | null; readonly version: number }
export interface AssetCharacteristics {
 readonly category: string; readonly description: string; readonly brand: string | null; readonly model: string | null;
 readonly size: string | null; readonly color: string | null; readonly material: string | null; readonly identifyingMarks: string | null;
}
export interface OrderItemFieldsInput {
 readonly defects?: readonly VisitDefect[];
 readonly defectZone?: import('./defect-location').DefectZone | null;
 readonly defectSide?: import('./defect-location').DefectSide | null;
 readonly mode: OrderItemMode; readonly unit: OrderUnit; readonly quantity: number;
 readonly assetId?: string | null; readonly identityConfirmed?: boolean;
 readonly category: string; readonly description: string; readonly brand?: string | null; readonly model?: string | null;
 readonly size?: string | null; readonly color?: string | null; readonly material?: string | null; readonly identifyingMarks?: string | null;
 readonly conditionNote?: string | null; readonly observations?: string | null;
 /** Calendar date YYYY-MM-DD, never an instant. Unknown stays null. */
 readonly dueDate?: string | null;
}
export interface OrderItem extends AssetCharacteristics {
 readonly defects?: readonly VisitDefect[];
 readonly defectZone?: import('./defect-location').DefectZone;
 readonly defectSide?: import('./defect-location').DefectSide;
 readonly id: string; readonly orderId: string; readonly position: number; readonly mode: OrderItemMode;
 readonly unit: OrderUnit; readonly quantity: number; readonly assetId: string | null; readonly assetNumber: string | null; readonly photoVisitId?: string;
 readonly identityConfirmed: boolean; readonly conditionNote: string | null; readonly observations: string | null;
 readonly dueDate: string | null; readonly version: number; readonly createdAt: number; readonly updatedAt: number;
}
export interface OrderTotals { readonly pair: number; readonly piece: number; readonly individual: number; readonly groups: number; readonly positions: number }
export interface OrderDueSummary { readonly kind: 'no_due' | 'single' | 'range' | 'partial'; readonly earliest: string | null; readonly latest: string | null; readonly datedPositions: number; readonly undatedPositions: number }
export interface OrderSummary {
 readonly pickupState?: 'partial' | 'issued';
 readonly cancelledIntake?: true;
 readonly id: string; readonly number: string | null; readonly lifecycle: OrderLifecycle; readonly version: number;
 readonly customer: OrderCustomerReference; readonly totals: OrderTotals; readonly due: OrderDueSummary;
 readonly createdAt: number; readonly updatedAt: number; readonly registeredAt: number | null;
}
export interface OrderDetail extends OrderSummary {
 readonly contactId: string | null; readonly unitId: string | null; readonly notes: string | null;
 readonly items: readonly OrderItem[];
 readonly customerSnapshot: OrderCustomerSnapshot | null; readonly contactSnapshot: OrderContactSnapshot | null; readonly unitSnapshot: OrderUnitSnapshot | null;
 readonly createdBy: string; readonly updatedBy: string; readonly registeredBy: string | null;
}
export interface WorkplaceOrderDetail extends OrderDetail { readonly processing: import('@/processing/queue-contract').OrderProcessingSummary | null }
export interface SearchOrdersInput extends OrderPaginationInput { readonly query?: string; readonly accountId?: string; readonly kind?: CustomerKind; readonly lifecycle?: OrderListFilter }
export interface GetOrderInput { readonly id: string }
export interface OrderCommandInput { readonly commandId: string }
export interface CreateDraftInput extends OrderCommandInput { readonly accountId: string; readonly kind: CustomerKind; readonly contactId?: string | null; readonly unitId?: string | null; readonly notes?: string | null }
export interface DraftCommandInput extends OrderCommandInput { readonly id: string; readonly expectedVersion: number }
export interface UpdateDraftInput extends DraftCommandInput { readonly contactId?: string | null; readonly unitId?: string | null; readonly notes?: string | null }
export interface AddOrderItemInput extends DraftCommandInput, OrderItemFieldsInput {}
export interface UpdateOrderItemInput extends DraftCommandInput, OrderItemFieldsInput { readonly itemId: string }
export interface RemoveOrderItemInput extends DraftCommandInput { readonly itemId: string }
export interface OrderReviewVersions { readonly order: number; readonly customer: number; readonly contact: number | null; readonly unit: number | null; readonly assets: readonly { readonly id: string; readonly version: number }[] }
export interface OrderReview {
 readonly order: OrderDetail; readonly reviewDigest: string; readonly versions: OrderReviewVersions;
 readonly customerSnapshot: OrderCustomerSnapshot; readonly contactSnapshot: OrderContactSnapshot | null; readonly unitSnapshot: OrderUnitSnapshot | null;
}
export type IntakeShelves = Readonly<Record<string, string>>;
export function validIntakeShelves(value: unknown): value is IntakeShelves {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
 const entries = Object.entries(value);
 return entries.length > 0 && entries.length <= ORDER_MAX_ITEMS && entries.every(([itemId, shelf]) =>
   /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(itemId) && typeof shelf === 'string' && validShelfChoice(shelf));
}
export interface RegisterOrderInput extends DraftCommandInput { readonly intakeShelves?: IntakeShelves; readonly expectedCustomerVersion: number; readonly reviewDigest: string }
export type OrderOperation = 'create-draft' | 'update-draft' | 'add-item' | 'update-item' | 'remove-item' | 'register-order';
/** Minimal receipt has no customer description or admission payload. Resolve orderId to refresh authorized details. */
export interface OrderMutationResult {
 readonly commandId: string; readonly operation: OrderOperation; readonly orderId: string; readonly number: string | null;
 readonly lifecycle: OrderLifecycle; readonly version: number; readonly itemId: string | null;
 readonly replayed: boolean; readonly alreadyRegistered: boolean;
}
export interface AssetSummary extends AssetCharacteristics {
 readonly id: string; readonly number: string; readonly accountId: string; readonly kind: CustomerKind;
 readonly unit: OrderUnit; readonly version: number; readonly createdAt: number; readonly updatedAt: number; readonly activeVisit: boolean;
}
export interface SearchAssetsInput extends OrderPaginationInput { readonly accountId: string; readonly kind: CustomerKind; readonly query?: string }
export interface GetAssetInput { readonly accountId: string; readonly kind: CustomerKind; readonly id: string }
export interface AssetVisit { readonly visitId: string; readonly tag: string|null; readonly handover: string|null; readonly orderId: string; readonly orderNumber: string; readonly lifecycle: Exclude<OrderLifecycle, 'Draft'>; readonly registeredAt: number; readonly item: OrderItem }
export interface AssetHistoryInput extends GetAssetInput, OrderPaginationInput {}
export type OrderPage<T> = CustomerPage<T>;
export type OrderErrorCode = AccessErrorCode | 'NOT_FOUND' | 'INVALID_RELATION' | 'ARCHIVED' | 'LIMIT_REACHED' | 'COMMAND_EXPIRED' | 'REVIEW_REQUIRED' | 'EMPTY_ORDER' | 'ASSET_ACTIVE' | 'DUPLICATE_ASSET' | 'IMMUTABLE_ORDER';
export type OrderApiResponse<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly error: OrderErrorCode | 'INVALID_REQUEST' };
