"use client";

import { CustomerWorkspaceLink as Link } from "@/customer-workspace/customer-workspace-link";
import { usePricingWorkspace } from "@/service-pricing/pricing-workspace-provider";
import { useState } from "react";
import { useLocalization } from "@/localization/localization-provider";
import { DaySummaryDashboard } from '@/day-summary/dashboard';
import {FinanceWorkspace} from "@/costing/workspace";
import { AtelierWeeks } from "@/reports/atelier-weeks";
import { AtelierScene } from "@/atelier/glass-cast";
import { TechnicalStatus } from "@/components/foundation-screen";
import { Button, Checkbox, FormField, PageHeader, Select, TextInput } from "@/components/ui/controls";import { ConfirmDangerDialog, ConflictState, EmptyState, ErrorState, LoadingState, NoAccessState, QueuedState, Toast } from "@/components/ui/states";
import { formatNumber } from "@/localization/formatting";
import type { TranslationKey } from "@/localization/dictionaries/german";
import { CustomerDetail, CustomerList } from "./customer-workspace";
import { customerById, demoOrders, orderById, workLotsForOrder } from "./demo-source";
import { OrderDetail, OrderQuantities, OrdersTable, WorkLotsTable, exampleBatchOrder } from "./order-presentations";
import { findWorkspace, workspaceDefinitions, type WorkspaceId } from "./workspace-model";
import { useWorkspace } from "./workspace-provider";
import { useStaffAccess } from "@/staff-access/access-provider";
import {CapacitySettings} from "@/service-pricing/capacity-settings";
import { StaffSettings } from "@/staff-access/staff-settings";
import { useOrderWorkspace } from "@/order-workspace/order-workspace-provider";
import { PersistentOrderWorkspace } from "@/order-workspace/persistent-order-workspace";
import { InventoryWorkspace } from "@/inventory/inventory-workspace";
import { InvoiceArchive } from '@/invoice-archive/workspace';
import { CommunicationWorkspace } from '@/document-mail/mailbox-settings';
import { IssuerSettings } from '@/reception-documents/issuer-settings';
import { SettingsTabs } from '@/settings/settings-tabs';
import { StudioRules } from '@/settings/studio-rules';
import { MyView } from '@/settings/my-view';
import { ProcessingQueue } from "@/processing/processing-queue";
import { PersistentCustomerWorkspace } from "@/customer-workspace/persistent-customer-workspace";

import { ShiftWorkspace } from '@/shifts/shift-workspace';

function Overview() {
  const { messages } = useLocalization();
  const { enabled } = useWorkspace();
  const { hasPermission, session } = useStaffAccess();
  if (!enabled && session && hasPermission("workspace:reports")) return <DaySummaryDashboard key={session.contextId} />;
  const entryWorkspace = ["customers", "orders", "processing"].map(id => workspaceDefinitions.find(item => item.id === id)!).find(item => hasPermission(`workspace:${item.id}`));
  const canViewBatch = hasPermission("workspace:orders") || hasPermission("workspace:processing");
  return <><PageHeader eyebrow={messages.applicationName} title={messages.navOverview} />
    <AtelierScene lead={messages.atelierToday} accent={messages.atelierTodayAccent} caption={messages.overviewDescription}>
      {entryWorkspace && <Link prefetch={false} href={entryWorkspace.path} className="atelier-action">{entryWorkspace.id==='customers'?messages.overviewNextStep:messages[entryWorkspace.titleKey]} →</Link>}
    </AtelierScene>
    {enabled && canViewBatch && <section className="panel"><div className="section-heading"><div><p className="eyebrow">{messages.overviewExampleOnly}</p><h2>{exampleBatchOrder.number}</h2></div><Link prefetch={false} href={hasPermission("workspace:orders") ? `/orders/${exampleBatchOrder.id}` : "/processing"}>{hasPermission("workspace:orders") ? messages.viewOrder : messages.viewProcessing} →</Link></div><OrderQuantities order={exampleBatchOrder} /></section>}
    <div className="section-heading standalone-heading"><h2>{messages.overviewWorkspaces}</h2><span className="muted">{messages.developmentLabel}</span></div><div className="workspace-cards">{workspaceDefinitions.filter(item => ["orders", "customers", "processing"].includes(item.id) && hasPermission(`workspace:${item.id}`)).map((item, index) => <Link prefetch={false} className="workspace-card" href={item.path} key={item.id}><span className="card-index">{String(index + 1).padStart(2, "0")}</span><h3>{messages[item.titleKey]}</h3><span>{messages.openWorkspace} <span aria-hidden="true">↗</span></span></Link>)}</div>
    <TechnicalStatus />
  </>;
}
function OrdersList() {
  const { messages, locale } = useLocalization();
  const { getFilters, updateFilters } = useWorkspace();
  const filters = getFilters("orders");
  const rows = demoOrders.filter(order => (filters.state === "all" || order.status === filters.state) && `${order.number} ${customerById(order.customerId) ? messages[customerById(order.customerId)!.nameKey] : ""}`.toLocaleLowerCase().includes(filters.query.toLocaleLowerCase())).sort((a, b) => filters.sort === "oldest" ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date));
  return <section className="panel panel-table"><div className="table-toolbar"><FormField label={messages.searchLabel}>{id => <TextInput id={id} type="search" data-testid="orders-search" placeholder={messages.searchPlaceholder} value={filters.query} onChange={event => updateFilters("orders", { query: event.target.value })} />}</FormField><FormField label={messages.workflow}>{id => <Select id={id} data-testid="order-state-filter" value={filters.state} onChange={event => updateFilters("orders", { state: event.target.value })}><option value="all">{messages.filterAll}</option><option value="processing">{messages.stateProcessing}</option><option value="ready">{messages.stateReady}</option><option value="issued">{messages.stateIssued}</option></Select>}</FormField><FormField label={messages.sortLabel}>{id => <Select id={id} value={filters.sort} onChange={event => updateFilters("orders", { sort: event.target.value })}><option value="newest">{messages.sortNewest}</option><option value="oldest">{messages.sortOldest}</option></Select>}</FormField><span className="result-count" role="status">{messages.resultCount}: {formatNumber(rows.length, locale)}</span></div>{rows.length ? <OrdersTable orders={rows} /> : <div data-testid="filtered-empty"><EmptyState title={messages.noResultsTitle} description={messages.noResultsDescription} action={<Button variant="secondary" onClick={() => updateFilters("orders", { query: "", state: "all" })}>{messages.clearFilters}</Button>} /></div>}</section>;
}
function Processing() {
  const { messages } = useLocalization();
  const { hasPermission } = useStaffAccess();
  const { getFilters, updateFilters } = useWorkspace();
  const filters = getFilters("processing");
  const [example, setExample] = useState<"normal" | "error" | "loading" | "conflict" | "no-access" | "queued" | "first-run">("normal");
  const [stamp, setStamp] = useState(""), [danger, setDanger] = useState(false), [toast, setToast] = useState<string | null>(null);
  const show = (next: typeof example) => { setStamp(new Date(Date.now() - 120_000).toISOString()); setExample(next); };
  const order = orderById(filters.type) ?? exampleBatchOrder;
  const lots = workLotsForOrder(order.id).filter(lot => filters.state === "all" || filters.state === lot.state);
  return <><AtelierScene variant="batch" lead={messages.atelierCast} accent={messages.atelierBatch} caption={order.number} parts={lots.map(l=>({id:l.id,quantity:l.quantity,state:l.state==='processing'?'running':'finished'}))}/><section className="panel"><div className="section-heading"><div><p className="eyebrow">{messages.overviewExampleOnly}</p><h2>{order.number}</h2></div>{hasPermission("workspace:orders") && <Link prefetch={false} href={`/orders/${order.id}`}>{messages.viewOrder} →</Link>}</div><OrderQuantities order={order} /></section><section className="panel panel-table"><div className="table-toolbar"><FormField label={messages.order}>{id => <Select id={id} value={order.id} onChange={event => updateFilters("processing", { type: event.target.value })}>{demoOrders.map(option => <option value={option.id} key={option.id}>{option.number}</option>)}</Select>}</FormField><FormField label={messages.workflow}>{id => <Select id={id} value={filters.state} onChange={event => updateFilters("processing", { state: event.target.value })}><option value="all">{messages.filterAll}</option><option value="ready">{messages.stateReady}</option><option value="processing">{messages.stateProcessing}</option><option value="issued">{messages.stateIssued}</option></Select>}</FormField></div>{lots.length ? <WorkLotsTable lots={lots} /> : <div data-testid="filtered-empty"><EmptyState title={messages.noResultsTitle} description={messages.noResultsDescription} action={<Button variant="secondary" onClick={() => updateFilters("processing", { state: "all" })}>{messages.clearFilters}</Button>} /></div>}<p className="panel-note">{messages.quantityInvariant}</p></section>
    <details className="state-examples"><summary>{messages.demoStateLabel}</summary><div className="example-controls"><Button variant="secondary" onClick={() => setExample("error")}>{messages.showErrorExample}</Button><Button variant="secondary" onClick={() => setExample("loading")}>{messages.stateLoading}</Button><Button variant="secondary" onClick={() => show("conflict")}>{messages.showConflictExample}</Button><Button variant="secondary" onClick={() => show("no-access")}>{messages.showNoAccessExample}</Button><Button variant="secondary" onClick={() => show("queued")}>{messages.showQueuedExample}</Button><Button variant="secondary" onClick={() => show("first-run")}>{messages.showFirstRunExample}</Button><Button variant="secondary" onClick={() => setDanger(true)}>{messages.showDangerExample}</Button>{example !== "normal" && <Button variant="ghost" onClick={() => setExample("normal")}>{messages.resetExample}</Button>}</div>{example === "error" && <ErrorState title={messages.demoErrorTitle} description={messages.demoErrorDescription} action={<Button variant="secondary" onClick={() => setExample("normal")}>{messages.resetExample}</Button>} />}{example === "loading" && <LoadingState title={messages.stateLoading} description={messages.loadingDescription} />}{example === "conflict" && <ConflictState changedBy={messages.demoConflictBy} changedAt={stamp} onRefresh={() => setExample("normal")} onShowChanges={() => setExample("normal")} />}{example === "no-access" && <NoAccessState title={messages.demoNoAccessTitle} description={messages.demoNoAccessDescription} />}{example === "queued" && <QueuedState title={messages.demoQueuedTitle} description={messages.demoQueuedDescription} retryAt={stamp} />}{example === "first-run" && <EmptyState title={messages.demoFirstRunTitle} description={messages.demoFirstRunDescription} steps={[{ label: messages.demoStepShift, due: messages.demoStepDue }, { label: messages.demoStepOrder }, { label: messages.demoStepLot }]} />}</details>
    <ConfirmDangerDialog open={danger} title={messages.demoDangerTitle} description={messages.demoDangerDescription} onCancel={() => setDanger(false)} onConfirm={() => { setDanger(false); setToast(messages.demoDangerDone); }} /><Toast message={toast} onDone={() => setToast(null)} />
  </>;
}
export function WorkspaceScreen({ workspaceId, recordId }: { workspaceId: WorkspaceId; recordId?: string }) {
  const { messages } = useLocalization();
  const { enabled, setEnabled } = useWorkspace();
  const { hasPermission } = useStaffAccess();
  const canDemo = hasPermission("workspace:customers") || hasPermission("workspace:orders") || hasPermission("workspace:processing");
    const orderWorkspace = useOrderWorkspace();
  const pricing = usePricingWorkspace();
  const definition = findWorkspace(workspaceId)!;
  if (workspaceId === "finance" && !enabled && hasPermission("workspace:finance")) return <FinanceWorkspace/>;
  if (workspaceId === "invoices") return enabled ? <PageHeader title={messages.navInvoices} description={messages.shDemo}/> : <InvoiceArchive invoiceId={recordId}/>;
  if (workspaceId === "communication" && hasPermission("workspace:communication")) return enabled ? <PageHeader title={messages.navCommunication} description={messages.shDemo}/> : <CommunicationWorkspace/>;
  if (workspaceId === "inventory") return enabled ? <PageHeader title={messages.navInventory} description={messages.shDemo}/> : <InventoryWorkspace/>;
  if (workspaceId === "shifts") return <ShiftWorkspace />;
  if (workspaceId === "processing" && !enabled && !recordId) return <ProcessingQueue />;
  if (workspaceId === "orders" && !enabled && (!recordId || !orderById(recordId))) return <PersistentOrderWorkspace recordId={recordId} />;
  if ((workspaceId === "customers" || workspaceId === "organizations") && !enabled && (!recordId || !customerById(recordId))) return <PersistentCustomerWorkspace organizations={workspaceId === "organizations"} recordId={recordId} />;
  if (workspaceId === "reports" && hasPermission("workspace:reports")) return <AtelierWeeks />;
  if (workspaceId === "overview") return <Overview />;
  const descriptions: Record<Exclude<WorkspaceId, "overview" | "shifts" | "inventory">, TranslationKey> = { customers: "customersDescription", organizations: "organizationsDescription", orders: "ordersDescription", processing: "processingDescription", documents: "documentsDescription", invoices: "invoicesDescription", communication: "communicationDescription", finance: "financeDescription", reports: "reportsDescription", settings: "settingsDescription" };
  const customer = enabled && recordId ? customerById(recordId) : undefined;
  const order = enabled && recordId ? orderById(recordId) : undefined;
  const heading = customer ? messages[customer.nameKey] : order ? order.number : messages[definition.titleKey];
  return <><PageHeader title={heading} eyebrow={recordId ? messages[definition.titleKey] : undefined} description={messages[descriptions[workspaceId]]} />
    {workspaceId === "settings" ? <SettingsTabs label={messages.settingsTabsLabel} tabs={[
      ...(pricing.hasPermission("catalog:read") && !enabled ? [{ id: "prices", label: messages.settingsTabPrices, content: <section className="panel"><h2>{messages.pricingTitle}</h2><p className="field-help">{messages.pricingCatalogDescription}</p><Link href="/settings/services" className="button button-secondary" data-testid="settings-service-catalog">{messages.pricingOpenCatalog} →</Link></section> }] : []),
      ...(!enabled && pricing.ready && pricing.hasPermission("catalog:manage") ? [{ id: "norms", label: messages.settingsTabNorms, content: <CapacitySettings /> }] : []),
      ...(!enabled && hasPermission("settings:read") ? [{ id: "rules", label: messages.settingsTabRules, content: <StudioRules /> }] : []),
      ...((!enabled && hasPermission("workspace:finance")) || hasPermission("pickup:manage-locations") ? [{ id: "studio", label: messages.settingsTabStudio, content: <>{!enabled && hasPermission("workspace:finance") && <IssuerSettings />}{hasPermission("pickup:manage-locations") && <section className="panel"><h2>{messages.puShelves}</h2><p className="field-help">{messages.settingsPlacesIntro}</p><Link href="/orders#pickup" className="button button-secondary">{messages.settingsPlacesOpen} →</Link></section>}{!enabled && hasPermission("settings:read") && <StudioRules only={["shelves."]} />}</> }] : []),
      { id: "staff", label: hasPermission("staff:read") ? messages.settingsTabStaff : messages.settingsTabProfile, content: <StaffSettings /> },
      ...(hasPermission("workspace:communication") ? [{ id: "mail", label: messages.settingsTabMail, content: <section className="panel"><h2>{messages.settingsTabMail}</h2><p className="field-help">{messages.settingsMailIntro}</p><Link href="/communication" className="button button-secondary">{messages.settingsMailOpen} →</Link></section> }] : []),
      { id: "system", label: messages.settingsTabSystem, content: <>{canDemo && <section className="panel"><h2>{messages.demoLabel}</h2><div className="settings-controls"><Checkbox label={messages.demoLabel} checked={enabled} onChange={event => { const next = event.target.checked; orderWorkspace.requestGlobalNavigation(() => setEnabled(next)); }} /></div><p className="field-help">{messages.demoResetNotice}</p></section>}<TechnicalStatus /><section className="panel"><h2>{messages.developmentLabel}</h2><p className="muted">{messages.futurePortalBoundary}</p><p className="field-help">{messages.noBusinessWrites}</p></section></> },
      { id: "my-view", label: messages.settingsTabMyView, content: <MyView /> },
    ]} /> : definition.availability === "planned" ? <><EmptyState planned title={messages.plannedTitle} description={messages.plannedDescription} /><section className="panel"><h2>{messages[definition.titleKey]}</h2><p className="muted">{workspaceId === "communication" ? messages.communicationScope : messages[descriptions[workspaceId]]}</p><p className="field-help">{messages.noBusinessWrites}</p></section></> : !enabled ? <EmptyState title={messages.demoOffTitle} description={recordId ? messages.demoUnavailable : messages.demoOffDescription} action={<Button variant="secondary" onClick={() => orderWorkspace.requestGlobalNavigation(() => setEnabled(true))}>{messages.openWorkspace}</Button>} /> : customer ? <CustomerDetail key={customer.id} customer={customer} /> : order ? <OrderDetail key={order.id} order={order} /> : workspaceId === "customers" || workspaceId === "organizations" ? <CustomerList organizations={workspaceId === "organizations"} /> : workspaceId === "orders" ? <OrdersList /> : <Processing />}
  </>;
}
