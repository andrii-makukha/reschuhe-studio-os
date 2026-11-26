"use client";
import {useEffect,useState} from 'react';
import {Button,Dialog,FormField,PageHeader,TextInput} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {useStaffAccess} from '@/staff-access/access-provider';
import {useResponsibility} from '@/processing/responsibility-provider';
import {DryingPlaces} from '@/processing/drying-card';
import {countCopy,ml} from './count-form';
import {PackageForm,StockDetail} from './stock-panel';
import { PreparationGuide } from './preparation-guide';
import {illustrations,type InventoryView,type MaterialProfile} from './profile';
import {EquipmentPanel} from './equipment-panel';
import './inventory.css';

const text={
 de:{materials:'Pflegemittel',equipment:'Trocknung',assets:'Inventar',grid:'Raster',list:'Liste',custom:'Eigenes Material',empty:'Noch kein Wareneingang',edit:'Beschreibung bearbeiten',save:'Texte speichern',size:'Gebinde',body:'Beschreibung',title:'Bezeichnung',close:'Schließen'},
 ru:{materials:'Средства ухода',equipment:'Сушка',assets:'Инвентарь',grid:'Сетка',list:'Список',custom:'Свой материал',empty:'Без поступлений',edit:'Редактировать описание',save:'Сохранить тексты',size:'Упаковка',body:'Описание',title:'Название',close:'Закрыть'}
};
function ProfileEditor({profile}:{profile:MaterialProfile}){
  const {locale}=useLocalization(),m=text[locale],{send,feedback}=useResponsibility();
  const [editing,setDraft]=useState<MaterialProfile|null>(null);
  const committed=editing&&profile.revision>editing.revision&&(['titleDe','titleRu','bodyDe','bodyRu'] as const)
    .every(field=>profile[field]===editing[field].trim().normalize('NFC'));
  const draft=(!committed&&editing)||profile;
  const stale=draft.revision!==profile.revision;
  return <details><summary>{m.edit}</summary><form className="inventory-form" onSubmit={e=>{
    e.preventDefault();void send({action:'material-profile',commandId:crypto.randomUUID(),expectedVersion:draft.revision,code:profile.code,
      titleDe:draft.titleDe,titleRu:draft.titleRu,bodyDe:draft.bodyDe,bodyRu:draft.bodyRu});
  }}>
    {(['De','Ru'] as const).map(lang=>{
      const title='title'+lang as 'titleDe'|'titleRu',body='body'+lang as 'bodyDe'|'bodyRu',label=lang==='De'?'Deutsch':'Русский';
      return <fieldset key={lang}><legend>{label}</legend><FormField label={m.title+' · '+label}>{id=><TextInput id={id} required maxLength={100} value={draft[title]} onChange={e=>setDraft({...draft,[title]:e.target.value})}/>}</FormField>
        <FormField label={m.body+' · '+label}>{id=><textarea id={id} className="input" rows={4} required maxLength={2000} value={draft[body]} onChange={e=>setDraft({...draft,[body]:e.target.value})}/>}</FormField></fieldset>;
    })}
    {stale&&<p role="status">{locale==='ru'?'Другой сотрудник изменил карточку. Скопируйте нужные правки и откройте сохранённую версию.':'Die Karte wurde geändert. Kopieren Sie Ihre Änderungen und öffnen Sie die gespeicherte Version.'} <Button type="button" onClick={()=>setDraft(null)}>{locale==='ru'?'Открыть сохранённую версию':'Gespeicherte Version öffnen'}</Button></p>}
    <Button type="submit" disabled={stale||feedback==='pending'||feedback==='unknown'}>{m.save}</Button>
  </form></details>;
}
function Illustration({code}:{code:string}){
  const [x,y,width,height]=illustrations[code]!.split(' ');
  return <svg aria-hidden="true" className="inventory-art" data-code={code} viewBox={illustrations[code]} preserveAspectRatio="xMidYMid meet">
    <defs><clipPath id={'clip-'+code}><rect x={x} y={y} width={width} height={height}/></clipPath></defs>
    <image clipPath={'url(#clip-'+code+')'} width="1280" height="914" href={'/inventory/images/'+code}/>
  </svg>;
}
export function InventoryWorkspace(){
  const {locale,messages}=useLocalization(),m=text[locale],{hasPermission,session}=useStaffAccess();
  const {read,revision,feedback,retry}=useResponsibility(),[view,setView]=useState<InventoryView|null>(null);
  const [error,setError]=useState(false),[reload,refresh]=useState(0);
  const [section,setSection]=useState<'materials'|'equipment'|'assets'>('materials'),[layout,setLayout]=useState<'grid'|'list'>('grid');
  const [selected,select]=useState<string|null>(null),[reading,language]=useState(locale);
  const manage=hasPermission('stock:manage');
  useEffect(()=>{
    const ctrl=new AbortController();
    let busy=false;
    function load(){
    if(busy||ctrl.signal.aborted||document.hidden)return;
    busy=true;
    void read<InventoryView>({action:'inventory-view'},ctrl.signal).then(data=>{if(!ctrl.signal.aborted){setView(data);setError(false);}})
      .catch(()=>{if(!ctrl.signal.aborted){setError(true);setView(null);}}).finally(()=>{busy=false;});
    }
    load();const timer=window.setInterval(load,5000);document.addEventListener('visibilitychange',load);window.addEventListener('focus',load);
    return ()=>{ctrl.abort();window.clearInterval(timer);document.removeEventListener('visibilitychange',load);window.removeEventListener('focus',load);};
  },[read,revision,reload,session?.contextId]);
  const options=view?[...view.profiles.map(profile=>({key:profile.code,profile,card:view.cards.find(c=>c.productCode===profile.code)})),
    ...view.cards.filter(card=>!card.productCode).map(card=>({key:card.id,card,profile:undefined}))]:[];
  const current=options.find(row=>row.key===selected),profile=current?.profile,card=current?.card;
  const title=(p:MaterialProfile, inLanguage=locale)=>inLanguage==='ru'?p.titleRu:p.titleDe;
  const feedbackMessage=feedback==='unknown'?messages.qUnknown:feedback==='conflict'?messages.qConflict:feedback==='invalid'?messages.qInvalid:feedback==='target'?messages.qTargetInvalid:feedback==='clockConflict'?messages.workClockConflict:
    feedback==='done'?messages.qSaved:feedback==='pending'?messages.qSaving:null;
  const notice=feedbackMessage&&<p role="status">{feedbackMessage} {feedback==='unknown'&&<Button onClick={()=>void retry()}>{messages.retry}</Button>}</p>;
  return <div className="inventory-page"><PageHeader title={messages.navInventory}/>
    <div className="inventory-toolbar"><div className="inventory-switch">{(['materials','equipment','assets'] as const).map(s=>
      <button type="button" key={s} aria-pressed={s===section} onClick={()=>setSection(s)}>{m[s]}</button>)}</div>
    {section==='materials'&&<div className="inventory-switch">{(['grid','list'] as const).map(l=>
      <button type="button" key={l} aria-pressed={layout===l} onClick={()=>setLayout(l)}>{m[l]}</button>)}</div>}</div>
    {!current&&section!=='assets'&&notice}
    {error?<Button onClick={()=>refresh(v=>v+1)}>{messages.retry}</Button>:!view?<p role="status">{messages.stateLoading}</p>:section==='equipment'?
      <DryingPlaces places={view.places} expanded/>:section==='assets'?<EquipmentPanel equipment={view.equipment} places={view.places} notice={notice}/>:<>
      <ul className={'inventory-cards '+layout}>{options.map(({key,profile:p,card:c})=><li key={key}><button className="inventory-tile" onClick={()=>{language(locale);select(key);}}>
        {p?<Illustration code={p.code}/>:<span className="inventory-plain" aria-hidden="true">ml</span>}
        <span className="inventory-caption">{p&&<small>ScarpaVapor <b>{p.code}</b></small>}<strong>{p?title(p):c?.name}</strong>
          <span>{c?ml(c.balance,locale):m.empty}</span>{manage&&c&&c.latestCountDelta!==null&&c.latestCountDelta<0&&<small>{countCopy[locale].last} · {ml(c.latestCountDelta,locale)}</small>}</span>
      </button></li>)}</ul>
      {manage&&<details className="inventory-custom"><summary>{m.custom}</summary><PackageForm key={view.cards.length}/></details>}</>}
    <Dialog open={!!current} onClose={()=>select(null)} title={profile?'ScarpaVapor '+profile.code+' · '+title(profile,reading):card?.name??''} closeLabel={m.close}>
      {current&&<div className="inventory-sheet">{profile&&<>
        <div className="inventory-switch">{(['de','ru'] as const).map(lang=><button key={lang} aria-pressed={reading===lang} onClick={()=>language(lang)}>{lang==='de'?'Deutsch':'Русский'}</button>)}</div>
        <PreparationGuide code={profile.code} locale={reading}/>
        <p lang={reading}>{reading==='ru'?profile.bodyRu:profile.bodyDe}</p>
        {manage&&<ProfileEditor key={profile.code} profile={profile}/>}</>}
        {!profile&&card&&<PreparationGuide code={null} locale={locale}/>}
        {card?<><strong>{m.size} · {ml(card.bottleMl*100,locale)}</strong><StockDetail card={card}/></>:manage&&profile?<PackageForm profile={profile}/>:<p>{m.empty}</p>}
        {notice}</div>}
    </Dialog></div>;
}
