"use client";
import { useId, useState } from 'react';
import { FormField, Select, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import type { Shelf } from './pickup-contract';
import { shelfZones, zoneOf } from './reception-shelves';

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  shelves?: Shelf[] | null;
  disabled?: boolean;
  testId?: string;
}

export function ShelfSelector({label, value, onChange, shelves, disabled, testId}: Props) {
  const {messages} = useLocalization();
  const list = useId();
  const [selectedZone, setZone] = useState('');
  const zone = shelfZones.find(option => option.id === selectedZone);
  return <fieldset className="pu-shelf-selector" disabled={disabled}>
    <legend>{label}</legend>
    <div className="pu-shelf-fields">
      <FormField label={messages.shelfZone} help={zone && messages[zone.location]}>{(id,hint) => <Select id={id} aria-describedby={hint} value={selectedZone} onChange={event => {
        setZone(event.target.value);
        onChange('');
      }}>
        <option value="">{messages.shelfChooseZone}</option>
        {shelfZones.map(option => <option key={option.id} value={option.id}>{messages[option.label]}</option>)}
      </Select>}</FormField>
      {zone ? <FormField label={messages.shelfNumber}>{id => <Select id={id} value={value} onChange={event => onChange(event.target.value)}>
        <option value="">{messages.shelfChooseNumber}</option>
        {zone.numbers.map(number => <option key={number} value={number}>{number}</option>)}
      </Select>}</FormField> : <FormField label={messages.puPickShelf}>{id => <TextInput id={id} list={list}
        data-testid={testId} autoComplete="off" maxLength={14} value={value} placeholder="P-0001"
        onChange={event => onChange(event.target.value.trim().toUpperCase())}/>}</FormField>}
      <datalist id={list}>{shelves?.filter(shelf => !zoneOf(shelf.code)).map(shelf =>
        <option key={shelf.code} value={shelf.code}>{shelf.name ?? shelf.code}</option>)}</datalist>
    </div>
  </fieldset>;
}
