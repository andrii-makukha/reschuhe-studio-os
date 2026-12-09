"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useLocalization } from "@/localization/localization-provider";
import { formatNumber } from "@/localization/formatting";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Badge, Button, DataTable, Dialog, FormField, Select, TextInput, type Column } from "@/components/ui/controls";import { EmptyState } from "@/components/ui/states";
import { demoCustomers, ordersForCustomer, type DemoCustomer } from "./demo-source";
import { useWorkspace } from "./workspace-provider";
import { OrdersTable } from "./order-presentations";

export function CustomerList({ organizations = false }: { organizations?: boolean }) {
  const { messages, locale } = useLocalization();
  const { getFilters, updateFilters } = useWorkspace();
  const scope = organizations ? "organizations" : "customers";
  const filters = getFilters(scope);
  const rows = demoCustomers.filter(customer => (!organizations || customer.type === "b2b") && (filters.type === "all" || customer.type === filters.type) && `${customer.number} ${messages[customer.nameKey]}`.toLocaleLowerCase().includes(filters.query.toLocaleLowerCase()));
  const columns: Column<DemoCustomer>[] = [
    { id: "name", heading: messages.customer, render: customer => <Link prefetch={false} className="record-link" href={`/${customer.type === "b2b" ? "organizations" : "customers"}/${customer.id}${customer.type === "b2b" && !organizations ? "?from=customers" : ""}`} onClick={() => updateFilters(scope, { selectedId: customer.id })}>{messages[customer.nameKey]}</Link> },
    { id: "id", heading: messages.customerNumber, render: customer => <span className="technical-id">{customer.number}</span> },
    { id: "type", heading: messages.customerType, render: customer => <Badge>{customer.type.toUpperCase()}</Badge> },
    { id: "unit", heading: messages.organizationUnit, render: customer => customer.unitKey ? messages[customer.unitKey] : "—" },
    { id: "orders", heading: messages.navOrders, numeric: true, render: customer => formatNumber(ordersForCustomer(customer.id).length, locale) },
  ];
  return <section className="panel panel-table"><div className="table-toolbar"><FormField label={messages.searchLabel}>{id => <TextInput id={id} type="search" data-testid="customer-search" placeholder={messages.searchPlaceholder} value={filters.query} onChange={event => updateFilters(scope, { query: event.target.value })} />}</FormField>{!organizations && <FormField label={messages.filterLabel}>{id => <Select id={id} data-testid="customer-type-filter" value={filters.type} onChange={event => updateFilters(scope, { type: event.target.value })}><option value="all">{messages.filterAll}</option><option value="b2c">{messages.filterB2C}</option><option value="b2b">{messages.filterB2B}</option></Select>}</FormField>}<span className="result-count" role="status">{messages.resultCount}: {formatNumber(rows.length, locale)}</span></div>
    {rows.length ? <DataTable caption={organizations ? messages.navOrganizations : messages.navCustomers} rows={rows} columns={columns} selectedId={filters.selectedId} /> : <div data-testid="filtered-empty"><EmptyState title={messages.noResultsTitle} description={messages.noResultsDescription} action={<Button variant="secondary" onClick={() => updateFilters(scope, { query: "", type: "all" })}>{messages.clearFilters}</Button>} /></div>}
  </section>;
}
export function CustomerDetail({ customer }: { customer: DemoCustomer }) {
  const { messages } = useLocalization();
  const { getDraft, updateDraft } = useWorkspace();
  const searchParams = useSearchParams();
  // Only an allowlisted list ID affects navigation; arbitrary redirect URLs are ignored.
  const customerListOrigin = customer.type === "b2b" && searchParams.get("from") !== "customers" ? "/organizations" : "/customers";
  const draft = getDraft(customer.id);
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const validQuantity = /^\d+$/.test(draft.quantity) && Number.isSafeInteger(Number(draft.quantity)) && Number(draft.quantity) > 0;
  function prepareDraft() {
    setOpen(true);
  }
  const orders = ordersForCustomer(customer.id);
  return <><div className="context-links"><Link prefetch={false} href={customerListOrigin}>← {messages.backToList}</Link><Badge>{customer.type.toUpperCase()}</Badge></div><section className="panel"><div className="section-heading"><div><h2>{customer.number}</h2><p className="muted">{customer.type === "b2b" ? messages.organizationIdentityNote : messages.customerIdentityNote}</p></div><Button onClick={prepareDraft}>{messages.newOrder}</Button></div><dl className="metadata-grid">{customer.unitKey && <div><dt>{messages.organizationUnit}</dt><dd>{messages[customer.unitKey]}</dd></div>}<div><dt>{messages.contactPerson}</dt><dd>{messages.notSpecified}</dd></div><div><dt>{messages.payer}</dt><dd>{messages[customer.nameKey]}</dd></div></dl><p className="field-help">{messages.contactPending}</p></section>
    <section className="panel panel-table"><div className="section-heading"><h2>{messages.customerHistory}</h2></div>{orders.length ? <OrdersTable orders={orders} caption={messages.customerHistory} customerListOrigin={customerListOrigin} /> : <EmptyState title={messages.emptyTitle} description={messages.emptyDescription} />}</section>
    <Dialog open={open} onClose={() => setOpen(false)} title={messages.draftTitle} closeLabel={messages.close}><div className="draft-language"><LanguageSwitcher /></div><p className="dialog-copy">{messages.draftDescription}</p><div className="inline-notice" data-testid="unsaved-draft">{messages.draftUnsaved}<span>{messages.demoResetNotice}</span></div><form noValidate onSubmit={event => { event.preventDefault(); setAttempted(true); setChecked(validQuantity); if (!validQuantity) document.getElementById("draft-quantity")?.focus(); }}>
      <div className="form-field"><label htmlFor="draft-customer">{messages.customer}</label><TextInput id="draft-customer" value={messages[customer.nameKey]} readOnly /></div>
      <div className="form-field"><label htmlFor="draft-quantity">{messages.draftQuantity}</label><TextInput id="draft-quantity" data-testid="draft-quantity" type="text" inputMode="numeric" value={draft.quantity} aria-invalid={attempted && !validQuantity || undefined} aria-describedby={attempted && !validQuantity ? "quantity-error" : undefined} onChange={event => { updateDraft(customer.id, { quantity: event.target.value }); setChecked(false); }} />{attempted && !validQuantity && <p id="quantity-error" className="field-error" role="alert">{messages.draftQuantityError}</p>}</div>
      <div className="form-field"><label htmlFor="draft-notes">{messages.draftNotes}</label><textarea id="draft-notes" className="input" rows={3} value={draft.notes} onChange={event => { updateDraft(customer.id, { notes: event.target.value }); setChecked(false); }} /></div>
      {checked && <p className="inline-notice" role="status">{messages.draftChecked}</p>}<p className="field-help">{messages.draftNoSave}</p><div className="dialog-actions"><Button type="submit" variant="secondary">{messages.checkDraft}</Button><Button disabled>{messages.unavailableAction}</Button></div>
    </form></Dialog>
  </>;
}
