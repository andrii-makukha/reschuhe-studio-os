"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useLocalization } from "@/localization/localization-provider";
import { formatDate, formatNumber, formatPairUnit } from "@/localization/formatting";
import { Badge, Button, DataTable, Dialog, type Column } from "@/components/ui/controls";
import { customerById, demoOrders, itemsForOrder, ordersForAsset, workLotsForOrder, type DemoOrder, type DemoOrderState, type DemoWorkLot } from "./demo-source";
import { useWorkspace } from "./workspace-provider";
import { useStaffAccess } from "@/staff-access/access-provider";

export function OrderState({ state }: { state: DemoOrderState }) {
  const { messages } = useLocalization();
  const labels = { accepted: messages.stateAccepted, processing: messages.stateProcessing, ready: messages.stateReady, issued: messages.stateIssued };
  return <Badge tone={state === "ready" ? "success" : state === "processing" ? "info" : "neutral"}>{labels[state]}</Badge>;
}
export function OrderQuantities({ order }: { order: DemoOrder }) {
  const { messages, locale } = useLocalization();
  return <div className="quantity-summary">{[{ label: messages.acceptedQuantity, value: order.quantity, test: "accepted-count" }, { label: messages.readyQuantity, value: order.readyQuantity, test: "ready-count" }, { label: messages.remainingQuantity, value: order.quantity - order.readyQuantity - order.issuedQuantity, test: "working-count" }, { label: messages.issuedQuantity, value: order.issuedQuantity, test: "issued-count" }].map(item => <div key={item.test}><span>{item.label}</span><strong data-testid={item.test}>{formatNumber(item.value, locale)}</strong><small>{formatPairUnit(item.value, locale)}</small></div>)}</div>;
}
export function OrdersTable({ orders, caption, customerListOrigin }: { orders: readonly DemoOrder[]; caption?: string; customerListOrigin?: "/customers" | "/organizations" }) {
  const { messages, locale } = useLocalization();
  const { updateFilters, getFilters } = useWorkspace();
  const columns: Column<DemoOrder>[] = [
    { id: "number", heading: messages.orderNumber, render: order => <Link prefetch={false} className="record-link" href={`/orders/${order.id}${customerListOrigin === "/customers" && customerById(order.customerId)?.type === "b2b" ? "?from=customers" : ""}`} onClick={() => updateFilters("orders", { selectedId: order.id })}>{order.number}</Link> },
    { id: "customer", heading: messages.customer, render: order => { const customer = customerById(order.customerId); return customer ? messages[customer.nameKey] : messages.notSpecified; } },
    { id: "quantity", heading: messages.quantity, numeric: true, render: order => <>{formatNumber(order.quantity, locale)} <span className="muted">{formatPairUnit(order.quantity, locale)}</span></> },
    { id: "ready", heading: messages.readyQuantity, numeric: true, render: order => <span className="inline-progress"><span>{formatNumber(order.readyQuantity, locale)} / {formatNumber(order.quantity, locale)}</span><span className="progress-track" aria-hidden="true"><span style={{ width: `${100 * order.readyQuantity / order.quantity}%` }} /></span></span> },
    { id: "state", heading: messages.workflow, render: order => <OrderState state={order.status} /> },
    { id: "date", heading: messages.dueDate, render: order => formatDate(new Date(`${order.dueDate}T12:00:00Z`), locale) },
  ];
  return <DataTable caption={caption ?? messages.navOrders} rows={orders} columns={columns} selectedId={getFilters("orders").selectedId} />;
}
export function WorkLotsTable({ lots, onAsset }: { lots: readonly DemoWorkLot[]; onAsset?: (assetId: string) => void }) {
  const { messages, locale } = useLocalization();
  const columns: Column<DemoWorkLot>[] = [
    { id: "lot", heading: messages.workLot, render: lot => <><span className="technical-id">{lot.number}</span><small className="cell-detail">{messages[lot.serviceKey]}</small></> },
    { id: "asset", heading: messages.physicalItem, render: lot => lot.assetId ? (onAsset ? <Button variant="ghost" onClick={() => onAsset(lot.assetId!)}>{lot.assetId}</Button> : <span className="technical-id">{lot.assetId}</span>) : <span>{messages.anonymousBatch}</span> },
    { id: "quantity", heading: messages.quantity, numeric: true, render: lot => formatNumber(lot.quantity, locale) },
    { id: "state", heading: messages.workflow, render: lot => <OrderState state={lot.state} /> },
    { id: "qc", heading: messages.qualityControl, render: lot => lot.qualityState === "checked" ? messages.qcDemoPassed : messages.qcPending },
    { id: "responsibility", heading: messages.responsibility, render: () => messages.notAssigned },
  ];
  return <DataTable caption={messages.workLots} rows={lots} columns={columns} />;
}
export function OrderDetail({ order }: { order: DemoOrder }) {
  const { messages, locale } = useLocalization();
  const { hasPermission } = useStaffAccess();
  const { updateFilters } = useWorkspace();
  const searchParams = useSearchParams();
  const customer = customerById(order.customerId);
  const customerListContext = customer?.type === "b2b" && searchParams.get("from") === "customers" ? "?from=customers" : "";
  const [asset, setAsset] = useState<string | null>(null);
  const items = itemsForOrder(order.id);
  return <><div className="context-links"><Link prefetch={false} href="/orders">← {messages.backToList}</Link>{customer && <Link prefetch={false} href={`/${customer.type === "b2b" ? "organizations" : "customers"}/${customer.id}${customerListContext}`}>{messages.backToCustomer} →</Link>}</div>
    <section className="panel order-summary"><div className="section-heading"><h2>{messages.workflow}</h2><OrderState state={order.status} /></div><OrderQuantities order={order} /><dl className="metadata-grid"><div><dt>{messages.orderDate}</dt><dd>{formatDate(new Date(`${order.date}T12:00:00Z`), locale)}</dd></div><div><dt>{messages.dueDate}</dt><dd>{formatDate(new Date(`${order.dueDate}T12:00:00Z`), locale)}</dd></div><div><dt>{messages.payment}</dt><dd>{messages.paymentNotRecorded}</dd></div></dl></section>
    <section className="panel"><div className="section-heading"><h2>{messages.orderItems}</h2><span className="muted">{formatNumber(items.length, locale)}</span></div><div className="item-list">{items.map(item => <div key={item.id}><div><strong className="technical-id">{item.number}</strong><p className="muted">{item.assetId ? messages.individualItem : messages.anonymousBatch}</p>{item.assetId ? <Button variant="ghost" onClick={() => setAsset(item.assetId)}>{item.assetId} →</Button> : <p className="field-help">{messages.batchNotice}</p>}</div><span className="item-quantity">{formatNumber(item.quantity, locale)} <small>{formatPairUnit(item.quantity, locale)}</small></span></div>)}</div></section>
    <section className="panel panel-table"><div className="section-heading"><h2>{messages.workLots}</h2>{hasPermission("workspace:processing") && <Link prefetch={false} href="/processing" onClick={() => updateFilters("processing", { type: order.id, state: "all" })}>{messages.viewProcessing} →</Link>}</div><WorkLotsTable lots={workLotsForOrder(order.id)} onAsset={setAsset} /><p className="panel-note">{messages.quantityInvariant}</p></section>
    <div className="two-columns"><section className="panel"><h2>{messages.photos}</h2><p className="muted">{messages.photosEmpty}</p></section><section className="panel"><h2>{messages.eventHistory}</h2><p className="muted">{messages.eventsDemo}</p></section></div>
    <Dialog open={asset !== null} onClose={() => setAsset(null)} title={messages.assetHistory} closeLabel={messages.close}><p className="dialog-copy">{messages.sameAssetNotice}</p><strong className="technical-id">{asset}</strong><ul className="history-list">{asset && ordersForAsset(asset).map(visit => <li key={visit.id}><Link prefetch={false} href={`/orders/${visit.id}`} onClick={() => setAsset(null)}>{visit.number}</Link><span>{formatDate(new Date(`${visit.date}T12:00:00Z`), locale)}</span></li>)}</ul></Dialog>
  </>;
}
export const exampleBatchOrder = demoOrders.find(order => order.id === "demo-order-003")!;
