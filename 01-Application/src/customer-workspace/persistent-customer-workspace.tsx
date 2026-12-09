"use client";

import { CustomerSigning } from "@/signing/customer-signing";
import { CustomerOrders } from "@/order-workspace/persistent-order-workspace";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Badge, Button, DataTable, FormField, PageHeader, Select, TextInput, type Column } from "@/components/ui/controls";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { CommitFeedback } from "@/motion/motion-region";
import { useLocalization } from "@/localization/localization-provider";
import { formatDate, formatNumber } from "@/localization/formatting";
import { CUSTOMER_PAGE_LIMIT, type CustomerAccount, type CustomerHistoryEvent, type CustomerKind, type CustomerPage, type CustomerSort, type CustomerStatusFilter, type CustomerSummary } from "./customer-contract";
import { accountEditor, archiveEditor, customerPath } from "./customer-draft-commands";
import { CustomerWorkspaceLink as Link } from "./customer-workspace-link";
import { CustomerPagination } from "./customer-pagination";
import { CustomerEditorHost } from "./customer-editor-host";
import { customerErrorMessage } from "./customer-errors";
import { useCustomerQuery } from "./use-customer-query";
import { useCustomerWorkspace } from "./customer-workspace-provider";
import { OrganizationSections } from "./organization-sections";
import type { CustomerEditorDraft } from "./customer-draft";
import { useNavigationFocus } from "@/components/navigation/use-navigation-focus";

function useOpenEditor() {
  const workspace = useCustomerWorkspace();
  return (draft: CustomerEditorDraft) => { if (!workspace.drafts[draft.key]) workspace.putDraft(draft); workspace.setActiveEditor(draft.key); };
}
function CustomerListView({ organizations }: { organizations: boolean }) {
  const { messages, locale } = useLocalization();
  const workspace = useCustomerWorkspace();
  const kind = organizations ? "B2B" : workspace.customersKind;
  const state = workspace.listState(kind);
  const scope = kind === "B2B" ? "organizations" : "customers";
  const [composing, setComposing] = useState(false);
  // F58: "Intake" opens /customers#intake and focuses this search until the intake screen of F65 exists.
  const searchBar = useRef<HTMLDivElement>(null);
  useNavigationFocus("intake", searchBar, !organizations);
  const openEditor = useOpenEditor();
  const query = useCustomerQuery<CustomerPage<CustomerSummary>>("search", { kind, query: state.query, status: state.status, sort: state.sort, offset: state.offset, limit: CUSTOMER_PAGE_LIMIT }, composing ? 60_000 : 220);
  const probe = useCustomerQuery<CustomerPage<CustomerSummary>>("search", { kind, status: "all", query: "", sort: "number-asc", offset: 0, limit: 1 });
  const canRead = workspace.hasPermission(`${scope}:read`);
  const baseEmpty = !probe.loading && probe.data?.items.length === 0;
  useEffect(() => {
    if (query.loading || !state.selectedId || !query.data?.items.some(item => item.id === state.selectedId)) return;
    const frame = requestAnimationFrame(() => window.scrollTo({ top: state.scrollY, behavior: "auto" }));
    return () => cancelAnimationFrame(frame);
  }, [query.data, query.loading, state.selectedId, state.scrollY]);
  const columns: Column<CustomerSummary>[] = [
    { id: "name", heading: messages.customer, render: customer => <Link className="record-link" href={`${customerPath(customer.kind, customer.id)}${customer.kind === "B2B" && !organizations ? "?from=customers" : ""}`} onClick={() => workspace.updateList(kind, { selectedId: customer.id, scrollY: window.scrollY })}>{customer.displayName}</Link> },
    { id: "number", heading: messages.customerNumber, render: customer => <span className="technical-id">{customer.number}</span> },
    { id: "contact", heading: messages.customerContacts, render: customer => <>{customer.phone && <span className="cell-detail">{customer.phone}</span>}{customer.email && <span className="cell-detail">{customer.email}</span>}{!customer.phone && !customer.email && messages.notSpecified}</> },
    { id: "status", heading: messages.customerStatus, render: customer => <Badge tone={customer.status === "active" ? "success" : "neutral"}>{customer.status === "active" ? messages.customerActive : messages.customerArchived}</Badge> },
  ];
  if (!canRead) return <EmptyState title={messages.accessDeniedTitle} description={messages.accessDeniedDescription} />;
  return <><PageHeader title={organizations ? messages.navOrganizations : messages.navCustomers} description={messages.customerPersistentDescription} action={workspace.hasPermission(`${scope}:create`) ? <Button data-testid="customer-create" onClick={() => {
    const draft=accountEditor(kind, organizations ? "/organizations" : "/customers");
    const name=state.query.trim();
    const looksLikeName=/^[\p{L}\p{M}’'-]+(?: +[\p{L}\p{M}’'-]+)+$/u.test(name);
    openEditor(looksLikeName ? {...draft,values:{...draft.values,displayName:name}} : draft);
  }}>{kind === "B2B" ? messages.customerNewOrganization : messages.customerNewPrivate}</Button> : undefined} /><div className="inline-notice customer-development-notice">{messages.customerPersistentNotice}</div><CustomerEditorHost /><section className="panel panel-table"><div className="table-toolbar customer-list-toolbar" ref={searchBar}><FormField label={messages.searchLabel}>{id => <TextInput id={id} type="search" data-testid="customer-search" autoComplete="off" placeholder={messages.searchPlaceholder} value={state.query} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} onChange={event => workspace.updateList(kind, { query: event.target.value, offset: 0, selectedId: null, scrollY: 0 })} />}</FormField>{!organizations && <FormField label={messages.customerType}>{id => <Select id={id} data-testid="customer-type-filter" value={kind} onChange={event => workspace.setCustomersKind(event.target.value as CustomerKind)}><option value="B2C">{messages.filterB2C}</option><option value="B2B" disabled={!workspace.hasPermission("organizations:read")}>{messages.filterB2B}</option></Select>}</FormField>}<FormField label={messages.customerStatus}>{id => <Select id={id} data-testid="customer-status-filter" value={state.status} onChange={event => workspace.updateList(kind, { status: event.target.value as CustomerStatusFilter, offset: 0, selectedId: null })}><option value="active">{messages.customerActive}</option><option value="archived">{messages.customerArchived}</option><option value="all">{messages.customerAllStates}</option></Select>}</FormField><FormField label={messages.sortLabel}>{id => <Select id={id} data-testid="customer-sort" value={state.sort} onChange={event => workspace.updateList(kind, { sort: event.target.value as CustomerSort, offset: 0, selectedId: null })}><option value="number-asc" aria-label={messages.customerSortNumberAscLabel} title={messages.customerSortNumberAscLabel}>{messages.customerSortNumberAsc}</option><option value="number-desc" aria-label={messages.customerSortNumberDescLabel} title={messages.customerSortNumberDescLabel}>{messages.customerSortNumberDesc}</option><option value="name-asc">{messages.customerSortName}</option><option value="updated-desc">{messages.customerSortUpdated}</option></Select>}</FormField></div>{query.loading ? <p className="access-table-message" role="status">{messages.customerLoading}</p> : query.error ? <ErrorState title={messages.errorHeading} description={customerErrorMessage(query.error, messages) ?? messages.customerStorageUnavailable} /> : query.data?.items.length ? <><p className="panel-note" role="status">{messages.resultCount}: {formatNumber(query.data.items.length, locale)}</p><DataTable caption={organizations ? messages.navOrganizations : messages.navCustomers} columns={columns} rows={query.data.items} selectedId={state.selectedId ?? undefined} /></> : <div data-testid={baseEmpty && !state.query ? "customer-empty" : "filtered-empty"}><EmptyState title={baseEmpty && !state.query ? messages.customerEmptyTitle : messages.noResultsTitle} description={baseEmpty && !state.query ? messages.customerEmptyDescription : messages.noResultsDescription} action={!baseEmpty ? <Button variant="secondary" onClick={() => workspace.updateList(kind, { query: "", status: "active", offset: 0 })}>{messages.clearFilters}</Button> : undefined} /></div>}{query.data && !query.loading && <CustomerPagination page={query.data} onChange={offset => workspace.updateList(kind, { offset, selectedId: null, scrollY: 0 })} />}</section></>;
}
function CustomerHistory({ kind, id }: { kind: CustomerKind; id: string }) {
  const { messages, locale } = useLocalization();
  const workspace = useCustomerWorkspace();
  const state = workspace.listState(`history:${id}`);
  const query = useCustomerQuery<CustomerPage<CustomerHistoryEvent>>("history", { kind, accountId: id, limit: CUSTOMER_PAGE_LIMIT, offset: state.offset });
  const entity = (type: CustomerHistoryEvent["entityType"]) => type === "contact" ? messages.customerEntityContact : type === "unit" ? messages.customerEntityUnit : messages.customerEntityAccount;
  const action = (type: CustomerHistoryEvent["eventType"]) => type === "created" ? messages.customerEventCreated : type === "archived" ? messages.customerEventArchived : type === "restored" ? messages.customerEventRestored : messages.customerEventUpdated;
  return <section className="panel"><h2>{messages.customerChangeHistory}</h2>{query.loading ? <p className="field-help" role="status">{messages.stateLoading}</p> : query.error ? <p className="field-error" role="alert">{customerErrorMessage(query.error, messages)}</p> : query.data?.items.length ? <ul className="customer-history-list">{query.data.items.map(event => <li key={event.id}><time dateTime={new Date(event.occurredAt).toISOString()}>{formatDate(event.occurredAt, locale, { dateStyle: "short", timeStyle: "short" })}</time><strong>{entity(event.entityType)} · {action(event.eventType)}</strong><span>{event.actorDisplayName}</span></li>)}</ul> : <p className="field-help">{messages.customerHistoryEmpty}</p>}{query.data && <CustomerPagination page={query.data} onChange={offset => workspace.updateList(`history:${id}`, { offset })} />}</section>;
}
function CustomerRecord({ kind, id }: { kind: CustomerKind; id: string }) {
  const { messages } = useLocalization();
  const params = useSearchParams();
  const workspace = useCustomerWorkspace();
  const query = useCustomerQuery<CustomerAccount>("get", { kind, id });
  const openEditor = useOpenEditor();
  const origin = `${customerPath(kind, id)}${kind === "B2B" && params.get("from") === "customers" ? "?from=customers" : ""}`;
  const back = kind === "B2B" && params.get("from") !== "customers" ? "/organizations" : "/customers";
  if (!query.data) return <><PageHeader title={kind === "B2B" ? messages.navOrganizations : messages.navCustomers} description={messages.customerPersistentDescription} />{query.loading ? <LoadingState title={messages.stateLoading} description={messages.customerLoading} /> : <ErrorState title={messages.customerNotFound} description={customerErrorMessage(query.error, messages) ?? messages.customerNotFound} action={<Link href={back} className="button button-secondary">{messages.backToList}</Link>} />}</>;
  const account = query.data;
  const scope = kind === "B2B" ? "organizations" : "customers";
  const address = account.address ? [[account.address.street, account.address.houseNumber].filter(Boolean).join(" "), account.address.addressExtra, [account.address.postalCode, account.address.city].filter(Boolean).join(" "), account.address.countryCode].filter(Boolean) : [];
  return <><PageHeader title={account.displayName} description={messages.customerPersistentDescription} /><div className="inline-notice customer-development-notice">{messages.customerPersistentNotice}</div><div className="context-links"><Link href={back}>← {messages.backToList}</Link><Badge>{account.kind}</Badge></div><CustomerEditorHost />{!workspace.activeEditor && workspace.lastCommit?.accountId === account.id && workspace.lastCommit.accountVersion === account.version && <div data-testid="customer-save-confirmation"><CommitFeedback>{workspace.lastCommit.operation === "create-private" || workspace.lastCommit.operation === "create-organization" ? messages.customerSaved : messages.customerChangesSaved}</CommitFeedback></div>}<section className="panel" data-testid="customer-record" aria-busy={query.loading}><div className="section-heading"><div><h2 className="technical-id" data-testid="customer-number">{account.number}</h2><Badge tone={account.status === "active" ? "success" : "neutral"}>{account.status === "active" ? messages.customerActive : messages.customerArchived}</Badge></div><div className="access-inline-actions">{account.status === "active" && workspace.hasPermission(`${scope}:update`) && <Button variant="secondary" disabled={query.loading} onClick={() => openEditor(accountEditor(kind, origin, account))}>{messages.customerEditRecord}</Button>}{workspace.hasPermission(`${scope}:archive`) && <Button variant="ghost" disabled={query.loading} data-testid={account.status === "active" ? "customer-archive" : "customer-restore"} onClick={() => openEditor(archiveEditor(accountEditor(kind, origin, account), account.status !== "archived"))}>{account.status === "active" ? messages.customerArchive : messages.customerRestore}</Button>}</div></div>{account.status === "archived" && <p className="inline-notice">{messages.customerArchivedNotice}</p>}<dl className="metadata-grid"><div><dt>{messages.customerPhone}</dt><dd>{account.phone ?? messages.notSpecified}</dd></div><div><dt>{messages.customerEmail}</dt><dd>{account.email ?? messages.notSpecified}</dd></div>{account.kind === "B2C" ? <><div><dt>{messages.customerFirstName}</dt><dd>{account.firstName ?? messages.notSpecified}</dd></div><div><dt>{messages.customerLastName}</dt><dd>{account.lastName ?? messages.notSpecified}</dd></div></> : <><div><dt>{messages.customerLegalName}</dt><dd>{account.legalName ?? messages.notSpecified}</dd></div><div><dt>{messages.customerTradingName}</dt><dd>{account.tradingName ?? messages.notSpecified}</dd></div></>}<div><dt>{messages.customerAddress}</dt><dd>{address.length ? address.map((line, index) => <span className="cell-detail" key={index}>{line}</span>) : messages.notSpecified}</dd></div></dl>{account.kind === "B2B" && <p className="field-help">{messages.customerLegalNote}</p>}</section>{account.kind === "B2B" && <OrganizationSections organization={account} origin={origin} />}<CustomerSigning key={account.id} accountId={account.id} active={account.status==="active"}/><CustomerOrders customer={account} origin={origin} /><CustomerHistory kind={kind} id={id} /></>;
}
export function PersistentCustomerWorkspace({ organizations = false, recordId }: { organizations?: boolean; recordId?: string }) {
  const { messages } = useLocalization();
  const workspace = useCustomerWorkspace();
  if (workspace.fault) return <><PageHeader title={organizations ? messages.navOrganizations : messages.navCustomers} /><ErrorState title={messages.errorHeading} description={customerErrorMessage(workspace.fault, messages) ?? messages.customerStorageUnavailable} action={<Button variant="secondary" onClick={workspace.retryData}>{messages.retry}</Button>} /></>;
  if (!workspace.ready) return <><PageHeader title={organizations ? messages.navOrganizations : messages.navCustomers} description={messages.customerPersistentDescription} /><LoadingState title={messages.stateLoading} description={messages.customerLoading} /></>;
  return recordId ? <CustomerRecord key={`${organizations}:${recordId}`} kind={organizations ? "B2B" : "B2C"} id={recordId} /> : <CustomerListView organizations={organizations} />;
}
