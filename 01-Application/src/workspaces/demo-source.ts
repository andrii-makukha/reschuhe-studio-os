import type { TranslationKey } from "@/localization/dictionaries/german";

export type DemoCustomer = Readonly<{
  id: string;
  number: string;
  type: "b2c" | "b2b";
  nameKey: TranslationKey;
  unitKey?: TranslationKey;
}>;
export type DemoOrderState = "accepted" | "processing" | "ready" | "issued";
export type DemoOrderItem = Readonly<{
  id: string;
  orderId: string;
  number: string;
  quantity: number;
  assetId: string | null;
  serviceKey: TranslationKey;
}>;
export type DemoWorkLot = Readonly<{
  id: string;
  number: string;
  orderId: string;
  orderItemId: string;
  quantity: number;
  assetId: string | null;
  state: "processing" | "ready" | "issued";
  serviceKey: TranslationKey;
  qualityState: "checked" | "pending";
}>;
export type DemoOrder = Readonly<{
  id: string;
  number: string;
  customerId: string;
  date: string;
  dueDate: string;
  quantity: number;
  readyQuantity: number;
  issuedQuantity: number;
  paymentState: "not-recorded";
  status: DemoOrderState;
  itemIds: readonly string[];
  workLotIds: readonly string[];
}>;

function freezeRows<T extends object>(rows: readonly T[]): readonly Readonly<T>[] {
  return Object.freeze(rows.map((row) => Object.freeze(row)));
}

/** Fixed synthetic read models. This module has no command, storage or server dependency. */
export const demoCustomers: readonly DemoCustomer[] = freezeRows([
  { id: "demo-customer-001", number: "DEMO-K-001", type: "b2c", nameKey: "customerDemoA" },
  { id: "demo-customer-002", number: "DEMO-K-002", type: "b2c", nameKey: "customerDemoB" },
  { id: "demo-organization-001", number: "DEMO-ORG-001", type: "b2b", nameKey: "organizationDemo", unitKey: "unitDemo" },
] satisfies DemoCustomer[]);

export const demoOrderItems: readonly DemoOrderItem[] = freezeRows([
  { id: "demo-item-001", orderId: "demo-order-001", number: "DEMO-P-001", quantity: 1, assetId: "DEMO-AS-001", serviceKey: "serviceDemoCare" },
  { id: "demo-item-002", orderId: "demo-order-002", number: "DEMO-P-002", quantity: 1, assetId: "DEMO-AS-001", serviceKey: "serviceDemoCare" },
  { id: "demo-item-003", orderId: "demo-order-002", number: "DEMO-P-003", quantity: 1, assetId: "DEMO-AS-002", serviceKey: "serviceDemoCare" },
  ...Array.from({ length: 5 }, (_, index) => ({ id: `demo-item-b2b-${index + 1}`, orderId: "demo-order-003", number: `DEMO-P-B${index + 1}`, quantity: 1, assetId: `DEMO-AS-B${index + 1}`, serviceKey: "serviceDemoCare" as const })),
  { id: "demo-item-b2b-group", orderId: "demo-order-003", number: "DEMO-P-B6", quantity: 25, assetId: null, serviceKey: "serviceDemoCare" },
] satisfies DemoOrderItem[]);

export const demoWorkLots: readonly DemoWorkLot[] = freezeRows([
  { id: "demo-lot-001", number: "DEMO-WL-001", orderId: "demo-order-001", orderItemId: "demo-item-001", quantity: 1, assetId: "DEMO-AS-001", state: "issued", serviceKey: "serviceDemoCare", qualityState: "checked" },
  { id: "demo-lot-002", number: "DEMO-WL-002", orderId: "demo-order-002", orderItemId: "demo-item-002", quantity: 1, assetId: "DEMO-AS-001", state: "processing", serviceKey: "serviceDemoCare", qualityState: "pending" },
  { id: "demo-lot-003", number: "DEMO-WL-003", orderId: "demo-order-002", orderItemId: "demo-item-003", quantity: 1, assetId: "DEMO-AS-002", state: "ready", serviceKey: "serviceDemoCare", qualityState: "checked" },
  ...Array.from({ length: 5 }, (_, index) => ({ id: `demo-lot-b2b-${index + 1}`, number: `DEMO-WL-B${index + 1}`, orderId: "demo-order-003", orderItemId: `demo-item-b2b-${index + 1}`, quantity: 1, assetId: `DEMO-AS-B${index + 1}`, state: "ready" as const, serviceKey: "serviceDemoCare" as const, qualityState: "checked" as const })),
  { id: "demo-lot-b2b-ready", number: "DEMO-WL-B6", orderId: "demo-order-003", orderItemId: "demo-item-b2b-group", quantity: 17, assetId: null, state: "ready", serviceKey: "serviceDemoCare", qualityState: "checked" },
  { id: "demo-lot-b2b-processing", number: "DEMO-WL-B7", orderId: "demo-order-003", orderItemId: "demo-item-b2b-group", quantity: 8, assetId: null, state: "processing", serviceKey: "serviceDemoCare", qualityState: "pending" },
] satisfies DemoWorkLot[]);

const orderDefinitions: readonly Omit<DemoOrder, "itemIds" | "workLotIds">[] = [
  { id: "demo-order-001", number: "DEMO-RS-001", customerId: "demo-customer-001", date: "2026-10-02", dueDate: "2026-10-09", quantity: 1, readyQuantity: 0, issuedQuantity: 1, paymentState: "not-recorded", status: "issued" },
  { id: "demo-order-002", number: "DEMO-RS-002", customerId: "demo-customer-001", date: "2026-11-03", dueDate: "2026-11-06", quantity: 2, readyQuantity: 1, issuedQuantity: 0, paymentState: "not-recorded", status: "processing" },
  { id: "demo-order-003", number: "DEMO-RS-003", customerId: "demo-organization-001", date: "2026-11-02", dueDate: "2026-11-06", quantity: 30, readyQuantity: 22, issuedQuantity: 0, paymentState: "not-recorded", status: "processing" },
];

export const demoOrders: readonly DemoOrder[] = freezeRows(orderDefinitions.map((order) => ({
  ...order,
  itemIds: Object.freeze(demoOrderItems.filter((item) => item.orderId === order.id).map((item) => item.id)),
  workLotIds: Object.freeze(demoWorkLots.filter((lot) => lot.orderId === order.id).map((lot) => lot.id)),
})));

export function customerById(id: string): DemoCustomer | undefined {
  return demoCustomers.find((customer) => customer.id === id);
}
export function orderById(id: string): DemoOrder | undefined {
  return demoOrders.find((order) => order.id === id);
}
export function ordersForCustomer(customerId: string): readonly DemoOrder[] {
  return Object.freeze(demoOrders.filter((order) => order.customerId === customerId));
}
export function itemsForOrder(orderId: string): readonly DemoOrderItem[] {
  return Object.freeze(demoOrderItems.filter((item) => item.orderId === orderId));
}
export function workLotsForOrder(orderId: string): readonly DemoWorkLot[] {
  return Object.freeze(demoWorkLots.filter((lot) => lot.orderId === orderId));
}
export function ordersForAsset(assetId: string): readonly DemoOrder[] {
  const orderIds = new Set(demoOrderItems.filter((item) => item.assetId === assetId).map((item) => item.orderId));
  return Object.freeze(demoOrders.filter((order) => orderIds.has(order.id)));
}

/** A deliberately read-only adapter: replace the implementation, not the presentation contracts. */
export const demoSource = Object.freeze({
  customers: demoCustomers,
  orders: demoOrders,
  orderItems: demoOrderItems,
  workLots: demoWorkLots,
  customerById,
  orderById,
  ordersForCustomer,
  itemsForOrder,
  workLotsForOrder,
  ordersForAsset,
});
