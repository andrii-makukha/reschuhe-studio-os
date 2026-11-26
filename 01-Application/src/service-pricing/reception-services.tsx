"use client";
import { useState } from 'react';
import { Button, FormField, Select } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { CustomerPagination } from '@/customer-workspace/customer-pagination';
import type { CatalogService, OrderPricing, PricingPage } from './pricing-contract';
import { formatPairQuantity, formatPieceQuantity } from '@/localization/formatting';
import { included, studioRateByCode, studioRates, studioDetails, studioPriceSource, suitableStudioRate } from './studio-price-list';
import { Money } from './pricing-presentation';
import { usePricingWorkspace } from './pricing-workspace-provider';
import { usePricingQuery } from './use-pricing-query';
import { PricingCommandFeedback } from './pricing-command-feedback';
import { selectionEditor } from './pricing-editor';
import { pricingErrorMessage } from './pricing-errors';

type Props = {open:boolean;setOpen:(value:boolean)=>void;pricing:OrderPricing; origin:string; locked:boolean; itemId:string; selectItem:(id:string)=>void};

export function ReceptionServices({ pricing, origin, locked, itemId, selectItem, open, setOpen }:Props) {
  const {locale}=useLocalization(), ru=locale==='ru', items=pricing.order.items;
  const forms=usePricingWorkspace().forms;
  const draft=forms['pricing-selection:'+pricing.order.id];
  const item=items.find(row=>row.id===(draft?.values.orderItemId??itemId))??items[0];
  if(!item) return null;
  return <section className="panel reception-services" aria-label={ru?'Подбор услуг':'Leistungen auswählen'}>
    <h3><Button variant="secondary" aria-expanded={open} disabled={locked} onClick={()=>setOpen(!open)}>{ru?'Подобрать услуги для изделия':'Leistungen für den Artikel wählen'} {open?'▴':'▾'}</Button></h3>
    {open&&<><FormField label={ru?'Изделие в заказе':'Artikel im Auftrag'}>{id=><Select id={id} value={item.id} disabled={locked||Boolean(draft)} onChange={e=>selectItem(e.target.value)}>
      {items.map(i=><option key={i.id} value={i.id}>{i.position} · {i.description} · {(i.unit==='pair'?formatPairQuantity:formatPieceQuantity)(i.quantity,locale)}</option>)}</Select>}</FormField>
    <ServiceChoices key={item.id} pricing={pricing} item={item} origin={origin} locked={locked} onSelect={()=>setOpen(true)}/></>}
  </section>;
}
function ServiceChoices({ pricing,item,origin,locked,onSelect }:{onSelect:()=>void;pricing:OrderPricing;item:OrderPricing['order']['items'][number];origin:string;locked:boolean}) {
  const {locale,messages}=useLocalization(),ru=locale==='ru',workspace=usePricingWorkspace();
  const [offset,setOffset]=useState(0);
  const page=usePricingQuery<PricingPage<CatalogService>>('search-services',{status:'active',limit:50,offset});
  const current=pricing.draft!.lines.filter(line=>line.orderItemId===item.id);
  const hasBase=current.some(line=>studioRateByCode.get(line.service.code)?.kind==='base');
  const key='pricing-selection:'+pricing.order.id;
  const form=workspace.forms[key], checked=form?.picks??{};
  const existing=new Set(current.map(line=>line.service.serviceId));
  const choices=(page.data?.items??[]).flatMap(service=>{
    if(!suitableStudioRate(service.code,item)||!service.units.includes(item.unit)||(service.categories.length&&!service.categories.includes(item.category)))return [];
    const price=service.prices.find(p=>p.active&&p.current&&p.kind===pricing.order.customer.kind&&p.unit===item.unit&&p.taxConfiguration.active&&p.taxConfiguration.current&&p.taxConfiguration.mode==='vat');
    if(!price) return [];
    const rate=studioRateByCode.get(service.code);
    return [{service,price,rate}];
  });
  const picks=Object.entries(checked).filter(([id])=>!existing.has(id));
  function toggle(id:string, priceId:string, base:boolean) {
    onSelect();
    const next={...checked};
    if(next[id]) delete next[id];
    else {
      if(base) for(const [key,entry] of Object.entries(next)) if(entry.base) delete next[key];
      next[id]={priceId,base};
    }
    if(Object.keys(next).length) workspace.putForm(selectionEditor(pricing.order.id,item.id,form?.expectedVersion??pricing.draft!.version,origin,next));
    else workspace.discardForm(key);
  }
  const groups=[{kind:'base',title:ru?'Базовая обработка':'Grundbehandlung'}, {kind:'extra',title:ru?'Дополнительно по согласованию':'Extras nach Zustimmung'}, {kind:'other',title:ru?'Другие услуги':'Weitere Leistungen'}];
  return <><p className="field-help">{included[ru?'ru':'de']} {ru?'Цену подтвердите с клиентом после осмотра.':'Endpreis nach Prüfung mit der Kundschaft vereinbaren.'}</p>
    {pricing.order.customer.kind==='B2B'&&pricing.order.totals.pair>=10&&<p>{ru?'От десяти пар для организаций согласуйте индивидуальные условия.':'Ab zehn Paar individuelle Firmenkonditionen vereinbaren.'}</p>}
    {page.loading&&<p role="status">{messages.stateLoading}</p>}{page.error&&<p role="alert">{pricingErrorMessage(page.error,messages)}</p>}
    {groups.map(group=>{
      const rows=choices.filter(row=>(row.rate?.kind??'other')===group.kind);
      if(group.kind!=='other') rows.sort((a,b)=>studioRates.indexOf(a.rate!)-studioRates.indexOf(b.rate!));
      if(!rows.length)return null;
      return <fieldset key={group.kind}><legend>{group.title}</legend><div className="reception-rate-grid">{rows.map(({service,price,rate})=>{
        const saved=existing.has(service.serviceId),base=rate?.kind==='base';
        return <label className="reception-rate" key={service.serviceId}>
          <input type="checkbox" checked={saved||Boolean(checked[service.serviceId])} disabled={locked||saved||Boolean(base&&hasBase)}
            onChange={()=>toggle(service.serviceId,price.id,Boolean(base))}/>
          <span>{ru?service.nameRu:service.nameDe}<small>{saved&&(ru?'В заказе · ':'Im Auftrag · ')}{rate?.kind==='base'?(ru?'от ':'ab '):rate?.kind==='extra'?'+ ':''}<Money cents={price.amountCents}/>
            {rate?.familyCents&&price.sourceNote===studioPriceSource&&price.amountCents===rate.cents&&<> · {ru?'4 пары от ':'4 Paar ab '}<Money cents={rate.familyCents}/></>}</small></span></label>;
      })}</div></fieldset>;
    })}
    {choices.some(row=>studioDetails[row.service.code])&&<details><summary>{ru?'Какая категория подходит':'Welche Kategorie passt?'}</summary><dl className="studio-rate-list">{choices.filter(row=>studioDetails[row.service.code]).map(({service})=><div key={service.code}><dt>{ru?service.nameRu:service.nameDe}</dt><dd>{studioDetails[service.code]![ru?'ru':'de']}</dd></div>)}</dl></details>}
    {page.data&&!choices.length&&<p>{ru?'Для этого изделия и типа клиента пока нет опубликованных цен. Индивидуальную услугу можно добавить через форму ниже.':'Für diesen Artikel und Kundentyp gibt es hier noch keinen veröffentlichten Preis. Individuelle Leistungen können unten erfasst werden.'} <Link href="/settings/services">{ru?'Посмотреть прайс':'Preisliste ansehen'}</Link></p>}
    {page.data&&(page.data.hasMore||offset>0)&&<CustomerPagination page={page.data} onChange={setOffset} disabled={locked||page.loading}/>}
    <PricingCommandFeedback commandKey={key} onReload={()=>{workspace.discardForm(key);workspace.refresh();}}/>
    {choices.length>0&&<Button disabled={locked||!picks.length} onClick={()=>void workspace.runCommand(key,'add-selection',{commandId:crypto.randomUUID(),orderId:pricing.order.id,orderItemId:item.id,expectedVersion:form!.expectedVersion,selections:picks.map(([serviceId,v])=>({serviceId,priceVersionId:v.priceId}))},origin,form)}>{ru?'Добавить выбранные услуги':'Auswahl hinzufügen'}{picks.length?' · '+picks.length:''}</Button>}
    {form&&<Button variant="ghost" disabled={locked} onClick={()=>workspace.discardForm(key)}>{ru?'Снять выбор':'Auswahl aufheben'}</Button>}
  </>;
}
