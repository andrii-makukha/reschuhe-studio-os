'use client';

import { Button, Checkbox, FormField, Select } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { studioRates } from '@/service-pricing/studio-price-list';
import type { OrderEditorValues } from './order-editor';
import { berlinDate } from '@/shifts/berlin-calendar';
import { ORDER_FIELD_LIMITS } from './order-contract';
import {
  hasOption, matchesOption, shoeBrands, shoeColors, shoeMaterials, shoeModels, shoeSizes, shoeTypes,
  toggleOption, visitConditions, withShoeDescription, type ShoeOption,
} from './shoe-presets';

export const shoeCopy = {
  de: { type: 'Schuhtyp', size: 'Schuhgröße', pick: 'Auswählen', custom: 'Eigene Angaben und Besonderheiten', notes: 'Eigener Befund und Notizen',
    identity: 'Merkmale des Schuhs', condition: 'Zustand bei diesem Besuch', multiple: 'Mehrfachauswahl', amount: 'Häufige Losgrößen',
    dates: ['Heute', 'Morgen', 'In einer Woche'], summary: 'Beschreibung auf der Karte', brand: 'Marke' },
  ru: { type: 'Вид обуви', size: 'Размер обуви', pick: 'Выбрать', custom: 'Свой вариант и особые приметы', notes: 'Свой осмотр и заметки',
    identity: 'Признаки обуви', condition: 'Состояние при этом визите', multiple: 'Можно выбрать несколько', amount: 'Частые размеры партии',
    dates: ['Сегодня', 'Завтра', 'Через неделю'], summary: 'Описание в карточке', brand: 'Марка' },
} as const;

function MultipleChoices({ label, options, value, onChange, disabled, maxLength, nested = false }: {
  label: string; options: readonly ShoeOption[]; value: string; onChange: (value: string) => void; disabled: boolean; maxLength: number; nested?: boolean;
}) {
  const { locale } = useLocalization();
  return <fieldset className="shoe-choices" disabled={disabled}>
    <legend className={nested ? "sr-only" : undefined}>{label}</legend>
    <div>{options.map(option => {
      const next = toggleOption(value, option, options, locale);
      return <Checkbox key={option.key} label={option[locale]} checked={hasOption(value, option)} disabled={next.length > maxLength}
        onChange={() => onChange(next)} />;
    })}</div>
  </fieldset>;
}

export function VisitConditionChoices({ value, onChange, disabled = false }: {
  value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  const { locale } = useLocalization();
  return <MultipleChoices label={shoeCopy[locale].condition} options={visitConditions} value={value}
    onChange={onChange} disabled={disabled} maxLength={1000}/>;
}

export function DueDateChoices({onChange, disabled}: {onChange: (date: string) => void; disabled: boolean}) {
  const {locale, messages} = useLocalization();
  return <div className="shoe-quantities" role="group" aria-label={messages.orderDueDate}>
    {[0, 1, 7].map((days, index) => <Button variant="secondary" key={days} disabled={disabled} onClick={() => {
      const calendarDay = new Date(berlinDate(Date.now()) + 'T12:00:00Z');
      calendarDay.setUTCDate(calendarDay.getUTCDate() + days);
      onChange(calendarDay.toISOString().slice(0, 10));
    }}>{shoeCopy[locale].dates[index]}</Button>)}
  </div>;
}

export function ShoeSelection({ values, onChange, disabled }: {
  values: OrderEditorValues; onChange: (patch: Partial<OrderEditorValues>) => void; disabled: boolean;
}) {
  const { locale, messages } = useLocalization(), m = shoeCopy[locale];
  const selectedType = shoeTypes.find(type => matchesOption(values.category, type));
  function change(patch: Partial<OrderEditorValues>) { onChange(withShoeDescription(values, patch)); }
  if(values.unit==='piece') {
    const articles=studioRates.filter(row=>row.unit==='piece');
    const selected=articles.find(row=>values.category===row.de||values.category===row.ru);
    return <FormField label={locale==='ru'?'Вид изделия':'Artikelart'}>{id=><Select id={id} disabled={disabled} value={selected?.code??(values.category?'custom':'')} onChange={e=>change({category:articles.find(row=>row.code===e.target.value)?.[locale]??''})}>
      <option value="">{m.pick}</option>{!selected&&values.category&&<option value="custom">{values.category}</option>}
      {articles.map(row=><option value={row.code} key={row.code}>{row[locale]}</option>)}</Select>}</FormField>;
  }
  return <fieldset className="shoe-selection" disabled={disabled} data-testid="shoe-selection">
    <legend>{m.identity}</legend>
    <div className="shoe-select-grid">
      <FormField label={m.type}>{id => <Select id={id} value={selectedType?.key ?? (values.category ? 'custom' : '')}
        onChange={e => change({ category: shoeTypes.find(type => type.key === e.target.value)?.[locale] ?? '' })}>
        <option value="">{m.pick}</option>
        {values.category && !selectedType && <option value="custom">{values.category}</option>}
        {shoeTypes.map(type => <option key={type.key} value={type.key}>{type[locale]}</option>)}
      </Select>}</FormField>
      {(['brand', 'size'] as const).map(field => {
        const options = field === 'brand' ? shoeBrands : shoeSizes;
        return <FormField key={field} label={m[field]}>{id => <Select id={id} value={values[field]} onChange={e =>
          change(field === 'brand' ? { brand: e.target.value, model: '' } : { size: e.target.value })}>
          <option value="">{m.pick}</option>
          {values[field] && !options.includes(values[field]) && <option>{values[field]}</option>}
          {options.map(value => <option key={value}>{value}</option>)}
        </Select>}</FormField>;
      })}
    {Object.hasOwn(shoeModels, values.brand) && <FormField label={messages.orderModel}>{id =>
      <Select id={id} value={values.model} onChange={e => change({ model: e.target.value })}>
        <option value="">{m.pick}</option>
        {values.model && !shoeModels[values.brand]!.includes(values.model) && <option>{values.model}</option>}
        {shoeModels[values.brand]!.map(model => <option key={model}>{model}</option>)}
      </Select>}</FormField>}
    </div>
    <div className="shoe-multiple">{(['material', 'color'] as const).map(field => {
      const label = field === 'material' ? messages.orderMaterial : messages.orderColor;
      return <details key={field}><summary>{label}<small>{values[field] || m.multiple}</small></summary>
        <MultipleChoices nested label={label} value={values[field]} options={field === 'material' ? shoeMaterials : shoeColors}
          disabled={disabled} onChange={value => change({ [field]: value })} maxLength={ORDER_FIELD_LIMITS.attribute}/>
      </details>;
    })}</div>
    {values.description && <p className="shoe-preview"><span>{m.summary}</span><strong>{values.description}</strong></p>}
  </fieldset>;
}
