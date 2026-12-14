"use client";
import { usePickupRead } from '@/pickup/use-pickup-read';
import { validShelfChoice } from '@/pickup/reception-shelves';
import { ShelfSelector } from '@/pickup/shelf-selector';
import type { Shelf } from '@/pickup/pickup-contract';
import { OrderItemPhotos } from '@/passport/visit-gallery';
import { PickupDesk } from '@/pickup/pickup-desk';
import { useResponsibility } from '@/processing/responsibility-provider';
import {QualitySourcePanel} from '@/reports/quality-source-panel';
import {OrderFeedbackPanel} from '@/feedback/order-feedback';
import {feedbackText} from '@/feedback/contract';
import {OrderCostPanel} from '@/costing/workspace';
import { LiveProcessingSummary } from '@/processing/order-summary';
import { OrderCardPanel } from '@/order-card/order-card-panel';
import {cardText} from '@/order-card/text';
import { OrderMailPanel } from '@/document-mail/order-mail-panel';
import { mailText } from '@/document-mail/text';
import { OrderDocuments } from '@/reception-documents/order-documents';
import { documentText } from '@/reception-documents/text';
import { OrderPricingWorkspace } from '@/service-pricing/order-pricing-workspace';
import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Badge, Button, Dialog, FormField, PageHeader, Select, TextInput } from '@/components/ui/controls';import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { CustomerPagination } from '@/customer-workspace/customer-pagination';
import { customerPath } from '@/customer-workspace/customer-draft-commands';
import type { CustomerAccount } from '@/customer-workspace/customer-contract';
import { useLocalization } from '@/localization/localization-provider';
import { formatDate, formatNumber } from '@/localization/formatting';
import { CommitFeedback, MotionRegion } from '@/motion/motion-region';
import { ORDER_FIELD_LIMITS, ORDER_MAX_ITEMS, ORDER_PAGE_LIMIT, type WorkplaceOrderDetail, type OrderItem, type OrderPage, type OrderReview, type OrderSummary } from './order-contract';
import { itemEditor, metadataEditor } from './order-editor';
import { OrderEditorHost } from './order-editor-host';
import { OrderCommandFeedback } from './order-command-feedback';
import { OrderDue, OrderItemCard, OrderQuantitySummary, OrderState, PersistentOrdersTable, ReadableNumber } from './order-presentations';
import { orderErrorMessage } from './order-errors';
import { OrderRequestError, useOrderWorkspace } from './order-workspace-provider';
import { useOrderQuery } from './use-order-query';

export function CustomerOrders({ customer, origin }: { customer: CustomerAccount; origin: string }) {
 const { messages } = useLocalization(); const workspace = useOrderWorkspace(); const router = useRouter();
 const state = workspace.listState(`customer:${customer.id}`); const query = useOrderQuery<OrderPage<OrderSummary>>('search-orders', { accountId: customer.id, kind: customer.kind, limit: ORDER_PAGE_LIMIT, offset: state.offset });
 const fromCustomers = customer.kind === 'B2B' && origin === `${customerPath(customer.kind, customer.id)}?from=customers`;
 const commandKey = `create:${customer.id}`; const command = workspace.commands[commandKey]; const mounted = useRef(true);
 useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
 function open(id: string) { if (mounted.current) router.push(`/orders/${id}${fromCustomers ? '?from=customers' : ''}`); }
 async function create() { const receipt = await workspace.runCommand(commandKey, 'create-draft', { accountId: customer.id, kind: customer.kind, commandId: crypto.randomUUID() }, origin); if (receipt) open(receipt.orderId); }
 if (!workspace.hasPermission('orders:read')) return null;
 return <section className="panel panel-table" data-testid="customer-orders"><div className="section-heading"><div><h2>{messages.navOrders}</h2><p className="field-help">{messages.orderCreateDescription}</p></div>{customer.status === 'active' && workspace.hasPermission('orders:create') && <Button data-testid="order-create" disabled={!workspace.ready || Boolean(command)} onClick={() => workspace.requestGlobalNavigation(() => { void create(); })}>{command?.state === 'pending' ? messages.orderSaving : messages.orderCreate}</Button>}</div><div className="order-feedback-inset"><OrderCommandFeedback commandKey={commandKey} onResolved={receipt => open(receipt.orderId)} /></div>{query.loading ? <p role="status" className="access-table-message">{messages.stateLoading}</p> : query.error ? <p role="alert" className="field-error">{orderErrorMessage(query.error, messages)}</p> : query.data?.items.length ? <PersistentOrdersTable orders={query.data.items} customer={false} fromCustomers={fromCustomers} /> : <div className="order-empty-history" data-testid="customer-orders-empty"><p className="field-help">{messages.orderCustomerHistoryEmpty}</p></div>}{query.data && <CustomerPagination page={query.data} onChange={offset => workspace.updateList(`customer:${customer.id}`, { offset })} />}</section>;
}
function OrdersList() {
 const { messages, locale } = useLocalization(); const workspace = useOrderWorkspace(); const {revision:pickupRevision}=useResponsibility(); const selectedKind=useSearchParams().get('kind');
 const kind=selectedKind==='B2C'||selectedKind==='B2B'?selectedKind:undefined;
 const listKey=kind?'orders:'+kind:'orders'; const state=workspace.listState(listKey); const [composing, setComposing] = useState(false);
 const query = useOrderQuery<OrderPage<OrderSummary>>('search-orders', { kind, query: state.query, lifecycle: state.lifecycle, limit: ORDER_PAGE_LIMIT, offset: state.offset }, composing ? 60_000 : 220,true,pickupRevision);
 useEffect(() => { if (query.loading || !state.selectedId || !query.data?.items.some(item => item.id === state.selectedId)) return; const frame = requestAnimationFrame(() => window.scrollTo({ top: state.scrollY, behavior: 'auto' })); return () => cancelAnimationFrame(frame); }, [query.data, query.loading, state.selectedId, state.scrollY]);
 return <><PageHeader title={kind?messages.navOrders+' · '+mailText[locale][kind]:messages.navOrders} description={messages.orderWorkspaceDescription} action={kind?<Link href="/orders" className="button button-secondary">{mailText[locale].allOrders}</Link>:<Link href="/customers" className="button button-secondary">{messages.navCustomers} →</Link>} /><div className="inline-notice">{messages.orderDevelopmentNotice}</div><PickupDesk/><section className="panel panel-table"><div className="table-toolbar"><FormField label={messages.searchLabel} help={messages.orderSearchHelp}>{(id, descriptionId) => <TextInput id={id} aria-describedby={descriptionId} data-testid="order-search" type="search" maxLength={ORDER_FIELD_LIMITS.query} autoComplete="off" value={state.query} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} onChange={event => workspace.updateList(listKey, { query: event.target.value, offset: 0, selectedId: null, scrollY: 0 })} />}</FormField><FormField label={messages.orderFilterState}>{id => <Select id={id} data-testid="order-lifecycle-filter" value={state.lifecycle} onChange={event => workspace.updateList(listKey, { lifecycle: event.target.value as typeof state.lifecycle, offset: 0, selectedId: null })}><option value="all">{messages.filterAll}</option><option value="Draft">{messages.orderDraft}</option><option value="Registered">{messages.orderRegistered}</option><option value="Accepted">{messages.pricingAccepted}</option><option value="CancelledIntake">{messages.orderFilterCancelledIntake}</option></Select>}</FormField></div>{query.loading ? <p className="access-table-message" role="status">{messages.stateLoading}</p> : query.error ? <ErrorState title={messages.errorHeading} description={orderErrorMessage(query.error, messages)} /> : query.data?.items.length ? <><p className="panel-note" role="status">{messages.resultCount}: {formatNumber(query.data.items.length, locale)}</p><PersistentOrdersTable orders={query.data.items} selectedId={state.selectedId ?? undefined} onOpen={order => workspace.updateList(listKey, { selectedId: order.id, scrollY: window.scrollY })} /></> : <div data-testid="orders-empty"><EmptyState title={state.query ? messages.noResultsTitle : messages.orderEmptyTitle} description={state.query ? messages.noResultsDescription : messages.orderEmptyDescription} action={state.query ? <Button variant="secondary" onClick={() => workspace.updateList(listKey, { query: '', lifecycle: 'all', offset: 0 })}>{messages.clearFilters}</Button> : undefined} /></div>}{query.data && !query.loading && <CustomerPagination page={query.data} onChange={offset => workspace.updateList(listKey, { offset, selectedId: null, scrollY: 0 })} />}</section></>;
}
function CustomerSnapshot({ snapshot, contact, unit }: { snapshot: OrderReview['customerSnapshot']; contact: OrderReview['contactSnapshot']; unit: OrderReview['unitSnapshot'] }) {
 const { messages } = useLocalization(); const address = snapshot.address;
 const addressText = address ? [[address.street, address.houseNumber].filter(Boolean).join(' '), address.addressExtra, [address.postalCode, address.city].filter(Boolean).join(' '), address.countryCode].filter(Boolean).join(', ') : null;
 return <section className="order-snapshot"><h3>{messages.orderAdmissionSnapshot}</h3><strong>{snapshot.displayName}</strong><span className="technical-id">{snapshot.number}</span><dl className="metadata-grid"><div><dt>{messages.customerPhone}</dt><dd>{snapshot.phone ?? messages.notSpecified}</dd></div><div><dt>{messages.customerEmail}</dt><dd>{snapshot.email ?? messages.notSpecified}</dd></div><div><dt>{messages.customerAddress}</dt><dd>{addressText ?? messages.notSpecified}</dd></div>{contact && <div><dt>{messages.orderContact}</dt><dd>{contact.displayName}{contact.phone && <span className="cell-detail">{contact.phone}</span>}{contact.email && <span className="cell-detail">{contact.email}</span>}</dd></div>}{unit && <div><dt>{messages.customerUnitLinked}</dt><dd>{unit.name}</dd></div>}</dl></section>;
}
function RegistrationReview({ review, onBack, origin }: { review: OrderReview; onBack: () => void; origin: string }) {
 const { messages } = useLocalization(); const workspace = useOrderWorkspace(); const order = review.order; const key = `register:${order.id}`; const command = workspace.commands[key];
 const [directoryRevision,refreshDirectory] = useState(0);
 const directory = usePickupRead<Shelf[]>({action:'pickup-locations',query:''},{nonce:directoryRevision});
 const [shelves,setShelves] = useState<Record<string,string>>({});
 const placing = Boolean(directory.value?.length);
 const canRegister = placing && order.items.every(item => item.conditionNote?.trim() && validShelfChoice(shelves[item.id] ?? ''));
 function register() { if (!canRegister || workspace.hasOpenWork(order.id)) return; void workspace.runCommand(key, 'register-order', { id: order.id, expectedVersion: review.versions.order, expectedCustomerVersion: review.versions.customer, reviewDigest: review.reviewDigest, intakeShelves:shelves, commandId: crypto.randomUUID() }, origin); }
 const error = workspace.errors[key];
 return <MotionRegion intent="panel"><section className="panel order-review-panel" data-testid="order-review-panel"><div className="section-heading"><div><p className="eyebrow">{messages.orderReviewVersions} {review.versions.order}</p><h2>{messages.orderReviewTitle}</h2></div><Badge>{messages.orderDraft}</Badge></div><p>{messages.orderReviewDescription}</p><CustomerSnapshot snapshot={review.customerSnapshot} contact={review.contactSnapshot} unit={review.unitSnapshot} /><OrderQuantitySummary totals={order.totals} /><div className="order-items-list">
 {order.items.map(item => <div key={item.id}>
   <OrderItemCard item={item} accountId={order.customer.id} kind={order.customer.kind} orderId={order.id}/>
   {placing && <ShelfSelector label={messages.intakeShelf+' · '+item.position} shelves={directory.value}
     testId={'intake-shelf-'+item.position} disabled={!!command} value={shelves[item.id] ?? ''}
     onChange={value=>setShelves(previous=>({...previous,[item.id]:value}))}/>}
   {placing && !item.conditionNote?.trim() && <p className="field-error">{messages.intakeMissingCondition}</p>}
 </div>)}
 {directory.error && <div className="inline-notice"><p role="status">{messages.queueTry}</p>
   <Button variant="secondary" onClick={()=>refreshDirectory(v=>v+1)}>{messages.retry}</Button></div>}
 </div>{order.notes && <div className="order-visit-notes"><h3>{messages.orderNotes}</h3><p>{order.notes}</p></div>}<div className="inline-notice"><strong>{messages.orderCommercialUnset}</strong><p>{messages.orderRegistrationBoundary}</p></div><OrderCommandFeedback commandKey={key} onReload={() => workspace.requestNavigation(() => { workspace.discardForm(key); workspace.refresh(); onBack(); }, [key])} /><div className="dialog-actions"><Button data-testid="order-register" disabled={!canRegister || Boolean(command) || Boolean(error) || Object.values(workspace.forms).some(form => form.orderId === order.id)} onClick={register}>{command?.state === 'pending' ? messages.orderSaving : messages.orderRegister}</Button><Button variant="secondary" disabled={Boolean(command)} onClick={onBack}>{messages.orderReviewBack}</Button></div></section></MotionRegion>;
}
function OrderRecord({ id }: { id: string }) {
 const { messages, locale } = useLocalization(); const workspace = useOrderWorkspace(); const params = useSearchParams(); const query = useOrderQuery<WorkplaceOrderDetail>('get-order', { id });
 const [review, setReview] = useState<OrderReview | null>(null); const [reviewing, setReviewing] = useState(false); const [reviewError, setReviewError] = useState<OrderRequestError['code'] | null>(null); const [removing, setRemoving] = useState<OrderItem | null>(null);
 const [mailSelection,chooseMail]=useState({id:'',request:0});
 const openMail=(documentId:string)=>chooseMail(old=>({id:documentId,request:old.request+1}));
 const mounted = useRef(true); const reviewSequence = useRef(0);
 useEffect(() => { mounted.current = true; return () => { mounted.current = false; reviewSequence.current += 1; }; }, []);
 const order = query.data;
 if (!order) return <><PageHeader title={messages.navOrders} description={messages.orderWorkspaceDescription} />{query.loading ? <LoadingState title={messages.stateLoading} description={messages.customerLoading} /> : <ErrorState title={messages.orderNotFound} description={orderErrorMessage(query.error, messages)} action={<Link href="/orders" className="button button-secondary">{messages.backToList}</Link>} />}</>;
 const origin = `/orders/${order.id}${params.get('from') === 'customers' ? '?from=customers' : ''}`;
 const customerOrigin = `${customerPath(order.customer.kind, order.customer.id)}${order.customer.kind === 'B2B' && params.get('from') === 'customers' ? '?from=customers' : ''}`;
 const form = Object.values(workspace.forms).find(candidate => candidate.orderId === id); const hasCommand = Object.values(workspace.commands).some(command => command.body.id === id); const canEdit = order.lifecycle === 'Draft' && workspace.hasPermission('orders:update');
 const removeKey = removing ? `remove:${order.id}:${removing.id}` : '';
 const recoveryCommands = Object.values(workspace.commands).filter(command => command.body.id === id && !(review && order.lifecycle === 'Draft' && command.key === `register:${id}`) && !(removing && command.key === removeKey) && !(form && order.lifecycle === 'Draft' && command.key === form.key));
 async function startReview() { if (form || hasCommand || reviewing) return; const sequence = ++reviewSequence.current; setReviewing(true); setReviewError(null); try { const result = await workspace.request<OrderReview>('review-order', { id }); if (mounted.current && sequence === reviewSequence.current) { if (workspace.hasOpenWork(id)) setReviewError('REVIEW_REQUIRED'); else setReview(result); } } catch (caught) { if (mounted.current && sequence === reviewSequence.current && caught instanceof OrderRequestError && caught.code !== 'ABORTED') setReviewError(caught.code); } finally { if (mounted.current && sequence === reviewSequence.current) setReviewing(false); } }
 function clearReview() { setReview(null); setReviewError(null); }
 return <><PageHeader title={order.number ?? messages.orderDraftShort} eyebrow={messages.navOrders} description={messages.orderWorkspaceDescription} /><div className="context-links"><Link href="/orders">← {messages.backToList}</Link><Link href={customerOrigin}>{messages.backToCustomer}: {order.customer.number}</Link><OrderState lifecycle={order.lifecycle} cancelled={order.cancelledIntake} /></div>
 {order.lifecycle !== 'Draft' && workspace.lastCommit?.orderId === order.id && workspace.lastCommit.lifecycle === order.lifecycle && <div data-testid="order-registration-confirmation"><CommitFeedback>{messages.orderRegisteredConfirmation}</CommitFeedback></div>}
 {order.lifecycle === 'Draft' && workspace.lastCommit?.orderId === order.id && workspace.lastCommit.version === order.version && <div data-testid="order-save-confirmation"><CommitFeedback>{workspace.lastCommit.operation === 'create-draft' ? messages.orderDraftCreated : messages.orderSaved}</CommitFeedback></div>}
 {recoveryCommands.map(command => <OrderCommandFeedback key={command.key} commandKey={command.key} />)}
 {review && order.lifecycle === 'Draft' ? <RegistrationReview review={review} onBack={clearReview} origin={origin} /> : <>
 <section className="panel" data-testid="order-record"><div className="section-heading"><div>{order.number ? <ReadableNumber value={order.number} /> : <p className="technical-id">{messages.orderNoNumber}</p>}<h2>{order.customerSnapshot?.displayName ?? order.customer.displayName}</h2><Link href={customerOrigin} className="field-help">{messages.orderCurrentCustomer} · {order.customer.number}</Link></div>{canEdit && !form && <Button variant="secondary" data-testid="order-edit-metadata" disabled={hasCommand || reviewing} onClick={() => workspace.putForm({ ...metadataEditor(order), origin })}>{messages.orderEditMetadata}</Button>}</div><OrderQuantitySummary totals={order.totals} />{(order.lifecycle==='Registered'||order.lifecycle==='Accepted')&&<nav className="order-desk-links" aria-label={locale==='ru'?'Разделы заказа':'Auftragsbereiche'}>{workspace.hasPermission('documents:issue') && <a href="#customer-order-card">{cardText[locale].title} ↓</a>}<a href="#order-services">{locale==='ru'?'Услуги и цена':'Leistungen und Preis'} ↓</a>{order.lifecycle==='Accepted' && <a href="#order-documents">{documentText[locale].title} ↓</a>}{workspace.hasPermission('workspace:communication')&&<a href="#order-mail" onClick={()=>openMail('')}>{mailText[locale].nav} ↓</a>}{workspace.hasPermission('aftercare:open') && <a href="#order-feedback">{feedbackText[locale].title} ↓</a>}<a href="#order-pickup">{locale==='ru'?'Бирки и выдача':'Etiketten und Abholung'} ↓</a></nav>}<dl className="metadata-grid"><div><dt>{messages.orderCreatedAt}</dt><dd>{formatDate(order.createdAt, locale, { dateStyle: 'medium', timeStyle: 'short' })}</dd></div><div><dt>{messages.orderDueDate}</dt><dd><OrderDue due={order.due} /></dd></div><div><dt>{messages.orderFilterState}</dt><dd>{order.lifecycle === 'Draft' ? messages.orderStoredDraftNotice : messages.orderLocked}</dd></div></dl>{order.notes && <div className="order-visit-notes"><h3>{messages.orderNotes}</h3><p>{order.notes}</p></div>}{order.customerSnapshot && <CustomerSnapshot snapshot={order.customerSnapshot} contact={order.contactSnapshot} unit={order.unitSnapshot} />}{order.lifecycle === 'Draft' && <div className="order-commercial-boundary"><strong>{messages.pricingDraftOnlyRegistered}</strong><p className="field-help">{messages.orderRegistrationBoundary}</p></div>}</section>
 <OrderEditorHost order={order} />
 <section className="panel" data-testid="order-composition"><div className="section-heading"><h2>{messages.orderComposition} <span className="muted">· {formatNumber(order.items.length, locale)}</span></h2>{canEdit && !form && <Button data-testid="order-item-add" disabled={hasCommand || reviewing || order.items.length >= ORDER_MAX_ITEMS} onClick={() => workspace.putForm({ ...itemEditor(order), origin })}>{messages.orderAddItem}</Button>}</div>{order.items.length ? <div className="order-items-list">{order.items.map(item => <OrderItemCard key={item.id} item={item} accountId={order.customer.id} kind={order.customer.kind} orderId={order.id} actions={canEdit && !form ? <><Button variant="secondary" data-testid="order-item-edit" disabled={hasCommand || reviewing} onClick={() => workspace.putForm({ ...itemEditor(order, item), origin })}>{messages.orderEditItem}</Button><Button variant="ghost" data-testid="order-item-remove" disabled={hasCommand || reviewing} onClick={() => setRemoving(item)}>{messages.orderRemoveItem}</Button></> : undefined}>
   {order.number && item.photoVisitId && workspace.hasPermission('orders:update') && workspace.hasPermission('assets:read') &&
     <OrderItemPhotos key={item.photoVisitId} visit={item.photoVisitId} number={order.number}/>}
 </OrderItemCard>)}</div> : <p className="field-help">{messages.orderCompositionEmpty}</p>}</section>
 {order.lifecycle === 'Draft' && workspace.hasPermission('orders:register') && <section className="panel order-next-step"><div><h2>{messages.orderReviewTitle}</h2><p className="field-help">{messages.orderReviewDescription}</p></div><Button data-testid="order-review" disabled={!order.items.length || Boolean(form) || hasCommand || reviewing} onClick={() => void startReview()}>{reviewing ? messages.stateLoading : messages.orderReview}</Button>{reviewError && <p role="alert" data-testid="order-conflict" className="field-error">{orderErrorMessage(reviewError, messages)}</p>}</section>}
 </>}
 {(order.lifecycle==='Registered'||order.lifecycle==='Accepted')&&<div id="order-pickup"><PickupDesk key={'pickup-'+order.id} orderId={order.id} customerName={order.customer.kind==='B2C'?order.customerSnapshot?.displayName:undefined}/>
   {order.lifecycle==='Accepted'&&workspace.hasPermission('workspace:communication')&&<a className="button button-secondary" href="#order-mail" onClick={()=>openMail('readiness')}>{mailText[locale].pickup}</a>}</div>}
 {order.lifecycle === 'Accepted' && workspace.hasPermission('workspace:finance') && <OrderCostPanel key={'cost-'+order.id} orderId={order.id} focusServiceId={params.get('marginService')}/>}
 {workspace.hasPermission('workspace:reports') && <QualitySourcePanel orderId={order.id}/>}
 {order.lifecycle!=='Draft' && <OrderFeedbackPanel orderId={order.id} sourceId={params.get('feedback')}/>}
 {order.processing && <LiveProcessingSummary key={order.id} orderId={order.id} initial={order.processing}/>}
 {(order.lifecycle === 'Registered' || order.lifecycle === 'Accepted') && <div id="order-services"><OrderPricingWorkspace order={order} origin={origin}/></div>}
 {order.lifecycle !== 'Draft' && <OrderCardPanel onMail={openMail} orderId={order.id} ready={order.lifecycle!=='Registered'}/>}
 {order.lifecycle === 'Accepted' && <OrderDocuments onMail={openMail} orderId={order.id}/>}
 {order.lifecycle!=='Draft'&&workspace.hasPermission('workspace:communication')&&<OrderMailPanel key={order.id+'-mail-'+mailSelection.request} initialDocument={mailSelection.id} initiallyOpen={mailSelection.request>0 || params.get('mail')==='history'} focusHistory={mailSelection.request===0 && params.get('mail')==='history'} orderId={order.id} customerHref={customerPath(order.customer.kind,order.customer.id)}/>}
 <Dialog open={Boolean(removing)} onClose={() => { if (!workspace.commands[removeKey]) setRemoving(null); }} title={messages.orderRemoveItem} closeLabel={messages.close}><p className="dialog-copy">{messages.orderRemoveDescription}</p><OrderCommandFeedback commandKey={removeKey} onResolved={() => setRemoving(null)} onReload={() => workspace.requestNavigation(() => { workspace.discardForm(removeKey); workspace.refresh(); setRemoving(null); }, [removeKey])} /><div className="dialog-actions"><Button data-testid="order-item-remove-confirm" disabled={Boolean(workspace.commands[removeKey])} onClick={() => { if (!removing) return; void workspace.runCommand(removeKey, 'remove-item', { id: order.id, itemId: removing.id, expectedVersion: order.version, commandId: crypto.randomUUID() }, origin).then(receipt => { if (receipt && mounted.current) setRemoving(null); }); }}>{messages.orderRemoveItem}</Button></div></Dialog>
 </>;
}
export function PersistentOrderWorkspace({ recordId }: { recordId?: string }) {
 const { messages } = useLocalization(); const workspace = useOrderWorkspace();
 if (workspace.fault) return <><PageHeader title={messages.navOrders} /><ErrorState title={messages.errorHeading} description={orderErrorMessage(workspace.fault, messages)} action={<Button variant="secondary" onClick={workspace.refresh}>{messages.retry}</Button>} /></>;
 if (!workspace.hasPermission('orders:read')) return <><PageHeader title={messages.navOrders} /><EmptyState title={messages.accessDeniedTitle} description={messages.accessDeniedDescription} /></>;
 if (!workspace.ready) return <><PageHeader title={messages.navOrders} /><LoadingState title={messages.stateLoading} description={messages.customerLoading} /></>;
 return recordId ? <OrderRecord key={recordId} id={recordId} /> : <OrdersList />;
}
