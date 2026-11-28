import type {Locale} from '@/localization/messages';
import {formatNumber,formatPairQuantity,formatPieceQuantity} from '@/localization/formatting';
import type {MailRecipient} from './contract';
import {studioLetter} from './letter';

export interface PickupCount {
  unit:'pair'|'piece'; total:number; available:number; pending:number; issued:number;
}
export interface PickupNotice {
  counts:PickupCount[]; snapshot:string; locale:Locale; recipient:string|null; version:number;
}
export function pickupPhase(counts:PickupCount[]) {
  if(!counts.some(c=>c.available))return counts.some(c=>c.pending)?'waiting':'collected';
  if(counts.some(c=>c.pending))return 'partial';
  return counts.some(c=>c.issued)?'remaining':'full';
}
export function pickupQuantities(counts:PickupCount[],field:'available'|'pending'|'issued',locale:Locale) {
  return counts.filter(c=>c[field]>0).map(c=>{
    if(c.unit==='pair'){
      if(locale==='ru'&&new Intl.PluralRules('ru').select(c[field])==='one')return formatNumber(c[field],locale)+' пару';
      return formatPairQuantity(c[field],locale);
    }
    if(locale==='de')return formatPieceQuantity(c[field],locale);
    const form=new Intl.PluralRules('ru').select(c[field]);
    return formatNumber(c[field],locale)+' '+(form==='one'?'изделие':form==='few'?'изделия':'изделий');
  }).join(locale==='de'?' und ':' и ');
}
export function pickupLetter(locale:Locale,recipient:MailRecipient,order:string,counts:PickupCount[]) {
  const phase=pickupPhase(counts);
  if(phase!=='full'&&phase!=='remaining')return null;
  const ready=pickupQuantities(counts,'available',locale),issued=pickupQuantities(counts,'issued',locale);
  const title=locale==='de'?(phase==='remaining'?'Der Rest Ihres Auftrags ist abholbereit':'Ihr Auftrag ist abholbereit'):
    (phase==='remaining'?'Оставшаяся часть заказа готова к выдаче':'Ваш заказ готов к выдаче');
  const lines=[locale==='de'?'Sie können jetzt '+ready+' bei uns im Studio abholen.':'Теперь в студии можно забрать '+ready+'.'];
  if(issued)lines.push(locale==='de'?'Bereits abgeholt haben Sie '+issued+'.':'Ранее вы уже забрали '+issued+'.');
  return studioLetter(locale,recipient,order,title,title+' · '+order+' · ReSchuhe Studio',lines);
}
