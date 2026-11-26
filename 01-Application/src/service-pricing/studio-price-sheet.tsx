"use client";
import { useState } from 'react';
import { Button, FormField, Select } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { Money } from './pricing-presentation';
import { usePricingWorkspace } from './pricing-workspace-provider';
import { PricingCommandFeedback } from './pricing-command-feedback';
import { included, studioRates, studioDetails } from './studio-price-list';
import type { TaxConfiguration } from './pricing-contract';

export function StudioPriceSheet({ manage, taxes, busy }: { manage: boolean; taxes: readonly TaxConfiguration[]; busy: boolean }) {
  const { locale } = useLocalization(), ru = locale === 'ru', workspace = usePricingWorkspace();
  const [tax, setTax]=useState('approved');
  const key='studio-list:install';
  return <details className="panel studio-sheet">
    <summary>{ru?'Прайс ReSchuhe · услуги и условия':'ReSchuhe-Preisliste · Leistungen und Bedingungen'}</summary>
    <p>{included[ru?'ru':'de']} {ru?'Окончательную цену согласуйте после осмотра, до обработки.':'Endpreis nach Prüfung und vor der Behandlung vereinbaren.'}</p>
    <dl className="studio-rate-list">{studioRates.map(rate=><div key={rate.code}><dt>{ru?rate.ru:rate.de}{studioDetails[rate.code]&&<small className="field-help">{studioDetails[rate.code]![ru?'ru':'de']}</small>}</dt>
      <dd>{rate.cents===null?(ru?'По осмотру':'Nach Prüfung'):<>{rate.kind==='extra'?'+':ru?'от ':'ab '}<Money cents={rate.cents}/></>}
      {rate.familyCents&&<> · {ru?'4 пары от ':'4 Paar ab '}<Money cents={rate.familyCents}/></>}</dd></div>)}</dl>
    <p>{ru?'Семейная цена действует на четыре пары одной категории. Доплаты согласуются отдельно. Для компаний, команд и клубов от десяти пар — индивидуальные условия.':'Familienpreis für genau vier Paar derselben Schuhkategorie. Extras separat vereinbaren. Individuelle Konditionen für Unternehmen, Teams und Vereine ab zehn Paar.'}</p>
    {manage&&<div className="studio-publication"><h3>{ru?'Опубликовать для приёмки':'Für die Annahme veröffentlichen'}</h3>
      <p className="field-help">{ru?'Цены включают утверждённые 19 % НДС. При первой публикации студия создаст профиль ставки и карточки услуг. Повторная публикация сохраняет действующие цены.':'Alle Plakatpreise enthalten die bestätigten 19 % MwSt. Bei der ersten Veröffentlichung legt das Studio Steuerprofil und Leistungen an. Bestehende Preise bleiben erhalten.'}</p>
      <FormField label={ru?'Налоговый профиль прайса':'Steuerprofil der Preisliste'}>{id=><Select id={id} value={tax} onChange={e=>setTax(e.target.value)}>
        <option value="approved">{ru?'Утверждённая ставка ReSchuhe · 19 %':'Bestätigter ReSchuhe-Steuersatz · 19 %'}</option>{taxes.filter(t=>t.active&&t.current&&t.mode==='vat'&&t.rateBps===1900).map(t=><option key={t.id} value={t.id}>{t.label} · {t.rateBps!/100} %</option>)}</Select>}</FormField>
      <Button disabled={!tax||busy||Boolean(workspace.commands[key])} onClick={()=>void workspace.runCommand(key,'install-studio-list',{commandId:crypto.randomUUID(),taxConfigurationId:tax==='approved'?null:tax},'/settings/services')}>{ru?'Опубликовать позиции прайса':'Preislistenpositionen veröffentlichen'}</Button>
      <PricingCommandFeedback commandKey={key}/>
    </div>}
  </details>;
}
