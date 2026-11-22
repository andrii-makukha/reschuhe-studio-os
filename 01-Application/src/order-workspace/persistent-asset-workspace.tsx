"use client";
import { useState } from 'react';
import {DefectLocationText} from './defect-location-fields';
import { VisitPhotos } from '@/passport/visit-gallery';
import { useSearchParams } from 'next/navigation';
import { Badge, Button, PageHeader, StatePanel } from '@/components/ui/controls';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { CustomerPagination } from '@/customer-workspace/customer-pagination';
import { customerPath } from '@/customer-workspace/customer-draft-commands';
import { useLocalization } from '@/localization/localization-provider';
import { formatDate } from '@/localization/formatting';
import { ORDER_PAGE_LIMIT, type AssetSummary, type AssetVisit, type OrderPage } from './order-contract';
import { OrderItemCard, OrderState, ReadableNumber } from './order-presentations';
import { orderErrorMessage } from './order-errors';
import { useOrderQuery } from './use-order-query';
import { useOrderWorkspace } from './order-workspace-provider';
function AssetRecord({ id, accountId, kind, orderId }: { id: string; accountId: string; kind: 'B2C' | 'B2B'; orderId: string | null }) {
 const [opened,setOpened]=useState<string[]>([]);
 const { messages, locale } = useLocalization(); const workspace = useOrderWorkspace(); const state = workspace.listState(`asset:${id}`);
 const query = useOrderQuery<AssetSummary>('get-asset', { id, accountId, kind }); const history = useOrderQuery<OrderPage<AssetVisit>>('asset-history', { id, accountId, kind, limit: ORDER_PAGE_LIMIT, offset: state.offset });
 if (!query.data) return <><PageHeader title={messages.assetTitle} />{query.loading ? <StatePanel kind="loading" title={messages.stateLoading} description={messages.customerLoading} /> : <StatePanel kind="error" title={messages.orderNotFound} description={orderErrorMessage(query.error, messages)} />}</>;
 const asset = query.data;
 return <><PageHeader title={asset.number} eyebrow={messages.ppTitle} description={messages.assetIdentityHelp} /><div className="context-links">{orderId && <Link href={`/orders/${orderId}`}>← {messages.backToOrder}</Link>}<Link href={customerPath(kind, accountId)}>{messages.backToCustomer}</Link></div><section className="panel" data-testid="asset-record"><div className="section-heading"><ReadableNumber value={asset.number} asset /><Badge tone={asset.activeVisit ? 'warning' : 'neutral'}>{asset.activeVisit ? messages.assetActiveVisit : messages.assetNoActiveVisit}</Badge></div><h2>{messages.assetCurrentCharacteristics}</h2><p>{asset.description}</p><dl className="metadata-grid">{[['orderCategory', asset.category], ['orderBrand', asset.brand], ['orderModel', asset.model], ['orderSize', asset.size], ['orderColor', asset.color], ['orderMaterial', asset.material], ['orderIdentifyingMarks', asset.identifyingMarks]].map(([key, value]) => <div key={key}><dt>{messages[key as keyof typeof messages]}</dt><dd>{value ?? messages.notSpecified}</dd></div>)}</dl></section><section className="panel" data-testid="asset-history"><h2>{messages.assetActualVisits}</h2><p className="field-help">{messages.assetHistoryDescription}</p>{history.loading ? <p role="status" className="field-help">{messages.stateLoading}</p> : history.error ? <p role="alert" className="field-error">{orderErrorMessage(history.error, messages)}</p> : history.data?.items.length ? <div className="order-items-list">{history.data.items.map(visit => <article className="order-asset-visit pp-visit" data-visit={visit.visitId} data-current={visit.orderId===orderId} key={visit.visitId}><div className="section-heading"><Link href={`/orders/${visit.orderId}`} className="record-link technical-id">{visit.orderNumber}</Link><OrderState lifecycle={visit.lifecycle} /></div><p className="field-help">{formatDate(visit.registeredAt, locale, { dateStyle: 'medium', timeStyle: 'short' })}</p>{visit.tag&&<p className="technical-id">{messages.puTag} · {visit.tag}{visit.handover&&' · '+visit.handover}</p>}<p className="pp-condition"><span>{messages.ppState}</span>{visit.item.conditionNote||messages.ppNone}<DefectLocationText zone={visit.item.defectZone} side={visit.item.defectSide}/></p>
    <OrderItemCard item={visit.item} accountId={accountId} kind={kind} orderId={visit.orderId} />
    <div className="pp-actions"><Button variant="secondary" aria-expanded={opened.includes(visit.visitId)} onClick={()=>setOpened(ids=>ids.includes(visit.visitId)?ids.filter(id=>id!==visit.visitId):[...ids,visit.visitId])}>{opened.includes(visit.visitId)?messages.ppHide:messages.ppOpen}</Button></div>
    {opened.includes(visit.visitId)&&<VisitPhotos visit={visit.visitId} number={visit.orderNumber} desk/>}</article>)}</div> : <p className="field-help">{messages.customerHistoryEmpty}</p>}{history.data && <CustomerPagination page={history.data} onChange={offset => workspace.updateList(`asset:${id}`, { offset })} />}</section></>;
}
export function PersistentAssetWorkspace({ assetId }: { assetId: string }) {
 const { messages } = useLocalization(); const workspace = useOrderWorkspace(); const params = useSearchParams(); const accountId = params.get('customer'); const kind = params.get('kind');
 if (workspace.fault) return <><PageHeader title={messages.assetTitle} /><StatePanel kind="error" title={messages.errorHeading} description={orderErrorMessage(workspace.fault, messages)} action={<Button variant="secondary" onClick={workspace.refresh}>{messages.retry}</Button>} /></>;
 if (!workspace.ready) return <><PageHeader title={messages.assetTitle} /><StatePanel kind="loading" title={messages.stateLoading} description={messages.customerLoading} /></>;
 if (!workspace.hasPermission('assets:read') || !accountId || (kind !== 'B2C' && kind !== 'B2B')) return <><PageHeader title={messages.assetTitle} /><StatePanel title={messages.accessDeniedTitle} description={messages.assetScopeMissing} /></>;
 return <AssetRecord key={`${assetId}:${accountId}:${kind}`} id={assetId} accountId={accountId} kind={kind} orderId={params.get('order')} />;
}
