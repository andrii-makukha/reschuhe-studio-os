import { describe, expect, it } from "vitest";
import { customerById, demoCustomers, demoOrderItems, demoOrders, demoSource, demoWorkLots, itemsForOrder, orderById, ordersForAsset, ordersForCustomer, workLotsForOrder } from "../../src/workspaces/demo-source";
import { findWorkspace, findWorkspaceByPath, workspaceDefinitions } from "../../src/workspaces/workspace-model";

describe("workspace navigation contract", () => {
  it("keeps a unique route and translated title for every workspace", () => {
    expect(workspaceDefinitions).toHaveLength(13);
    expect(new Set(workspaceDefinitions.map((workspace) => workspace.id)).size).toBe(13);
    expect(new Set(workspaceDefinitions.map((workspace) => workspace.path)).size).toBe(13);
    expect(findWorkspace("overview")?.path).toBe("/operations");
    expect(findWorkspaceByPath("/orders/demo-order-003")?.id).toBe("orders");
    expect(findWorkspaceByPath("/orders-invalid")).toBeUndefined();
    expect(findWorkspace("missing")).toBeUndefined();
    expect(findWorkspace("invoices")?.availability).toBe("available");
  });
});

describe("isolated synthetic read models", () => {
  it("keeps old and repeated visits separate while preserving the confirmed asset", () => {
    const visits = ordersForCustomer("demo-customer-001");
    expect(visits).toHaveLength(2);
    expect(new Set(visits.map((order) => order.id)).size).toBe(2);
    expect(ordersForAsset("DEMO-AS-001").map((order) => order.id)).toEqual(visits.map((order) => order.id));
    expect(customerById("demo-customer-001")?.type).toBe("b2c");
    expect(ordersForCustomer("demo-customer-002")).toEqual([]);
  });

  it("conserves B2B quantity across commercial positions and ready/processing work lots", () => {
    const order = orderById("demo-order-003");
    expect(order?.quantity).toBe(30);
    expect(order?.readyQuantity).toBe(22);
    const items = itemsForOrder("demo-order-003");
    const lots = workLotsForOrder("demo-order-003");
    expect(items.filter((item) => item.assetId !== null)).toHaveLength(5);
    expect(items.filter((item) => item.assetId === null).map((item) => item.quantity)).toEqual([25]);
    expect(lots.filter((lot) => lot.state === "ready").reduce((sum, lot) => sum + lot.quantity, 0)).toBe(22);
    expect(lots.filter((lot) => lot.state === "processing").reduce((sum, lot) => sum + lot.quantity, 0)).toBe(8);
    for (const item of items) {
      expect(lots.filter((lot) => lot.orderItemId === item.id).reduce((sum, lot) => sum + lot.quantity, 0)).toBe(item.quantity);
    }
  });

  it("has only synthetic identifiers and no write capability", () => {
    expect(demoCustomers.every((customer) => customer.number.startsWith("DEMO-"))).toBe(true);
    expect(demoOrders.every((order) => order.number.startsWith("DEMO-") && order.paymentState === "not-recorded")).toBe(true);
    expect(Object.isFrozen(demoSource)).toBe(true);
    for (const rows of [demoCustomers, demoOrders, demoOrderItems, demoWorkLots]) {
      expect(Object.isFrozen(rows)).toBe(true);
      expect(rows.every(Object.isFrozen)).toBe(true);
    }
    expect(Object.keys(demoSource).some((key) => /save|write|create|delete|update/i.test(key))).toBe(false);
    expect(customerById("unknown")).toBeUndefined();
    expect(orderById("unknown")).toBeUndefined();
  });
});
