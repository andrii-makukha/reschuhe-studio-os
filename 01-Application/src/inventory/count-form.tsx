"use client";
import {useState} from 'react';
import {Button,FormField,Select,TextInput} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {useResponsibility} from '@/processing/responsibility-provider';
import {countReasons,hundredths,type CountReason,type Material} from './materials';

export const countCopy={
 de:{title:'Inventur',start:'Bestand zählen',actual:'Gezählter Bestand (ml)',book:'Buchbestand',difference:'Differenz',reason:'Grund',note:'Erläuterung',choose:'Grund wählen',save:'Zählung bestätigen',cancel:'Abbrechen',stale:'Seit Beginn der Zählung gab es eine Buchung. Bitte den Bestand erneut prüfen.',restart:'Erneut zählen',last:'Letzte Zählung',adjustment:'Inventurdifferenz gesamt',matched:'Bestand bestätigt',damage:'Beschädigung oder Verderb',shortage:'Fehlbestand',return:'Rückgabe ins Lager',surplus:'Mehrbestand'},
 ru:{title:'Инвентаризация',start:'Сверить остаток',actual:'Фактически на полке (мл)',book:'По учёту',difference:'Разница',reason:'Причина',note:'Пояснение',choose:'Выберите причину',save:'Подтвердить пересчёт',cancel:'Отмена',stale:'С начала пересчёта остаток изменился. Проверьте количество на полке ещё раз.',restart:'Начать пересчёт заново',last:'Последняя сверка',adjustment:'Поправки по инвентаризации',matched:'Остаток подтверждён',damage:'Порча',shortage:'Недостача',return:'Возврат на склад',surplus:'Излишек'}
};
export function ml(amount:number,locale:string){return new Intl.NumberFormat(locale).format(amount/100)+(locale==='ru'?' мл':' ml');}
export function StockCountForm({card}:{card:Material}){
  const {locale}=useLocalization(),m=countCopy[locale],{send,feedback}=useResponsibility();
  const [base,setBase]=useState<{balance:number;version:number}|null>(null);
  const [amount,setAmount]=useState(''),[choice,setChoice]=useState<CountReason|''>(''),[note,setNote]=useState('');
  const [submitted,setSubmitted]=useState(false);
  const start=()=>{setAmount('');setChoice('');setNote('');setSubmitted(false);setBase({balance:card.balance,version:card.version});};
  if(base&&submitted&&feedback==='done'&&card.version>base.version)setBase(null);
  if(!base)return <Button variant="secondary" onClick={start}>{m.start}</Button>;
  const counted=hundredths(amount),delta=counted-base.balance,valid=Number.isSafeInteger(counted),reasons=countReasons(delta);
  const reason=valid&&delta===0?'matched':reasons.find(r=>r===choice);
  const stale=base.version!==card.version,busy=feedback==='pending'||feedback==='unknown';
  return <form className="inventory-form" aria-label={m.title} onSubmit={event=>{
    event.preventDefault();
    if(stale||busy||!valid||!reason||(delta!==0&&!note.trim()))return;
    setSubmitted(true);void send({action:'material-count',materialId:card.id,commandId:crypto.randomUUID(),expectedVersion:base.version,counted,reason,note:delta===0?'':note.trim()});
  }}>
    <strong>{m.title}</strong><span>{m.book} · {ml(base.balance,locale)}</span>
    <FormField label={m.actual}>{id=><TextInput id={id} required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} />}</FormField>
    {valid&&<p aria-live="polite">{m.difference} · {delta>0?'+':''}{ml(delta,locale)}</p>}
    {valid&&delta!==0&&<>
      <FormField label={m.reason}>{id=><Select required id={id} value={reason??''} onChange={e=>setChoice(e.target.value as CountReason)}>
        <option value="">{m.choose}</option>{reasons.map(r=><option value={r} key={r}>{m[r]}</option>)}</Select>}</FormField>
      <FormField label={m.note}>{id=><TextInput id={id} required maxLength={400} value={note} onChange={e=>setNote(e.target.value)} />}</FormField>
    </>}
    {stale&&<p role="status">{m.stale} <Button type="button" variant="secondary" disabled={busy} onClick={start}>{m.restart}</Button></p>}
    <div><Button type="submit" disabled={stale||busy||!valid||!reason||(delta!==0&&!note.trim())}>{m.save}</Button>{' '}
      <Button type="button" variant="secondary" disabled={busy} onClick={()=>setBase(null)}>{m.cancel}</Button></div>
  </form>;
}
