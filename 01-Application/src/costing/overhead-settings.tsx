"use client";

import { useState } from 'react';
import { Button, FormField, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { formatCurrency, formatDate, formatNumber } from '@/localization/formatting';
import { usePickupRead } from '@/pickup/use-pickup-read';
import { useResponsibility } from '@/processing/responsibility-provider';
import { parseMoneyInput } from '@/service-pricing/money-calculation';
import type { OverheadPolicy } from './contract';

const texts = {
  de: {
    title: 'Gemeinkosten verteilen', open: 'Noch offen', budget: 'Monatliches Gemeinkostenbudget (€ netto)',
    hours: 'Geplante produktive Stunden pro Monat', unit: 'Std.', hourly: 'pro produktiver Stunde',
    budgetHelp: 'Zum Beispiel Miete, Grundkosten für Strom und Versicherung. Bereits direkt erfasste Löhne und Materialien ausklammern.',
    help: 'Auftragsstunden des gesamten Teams für denselben Monat. Pausen, Wartezeit und unbeaufsichtigte Trocknung werden nicht belastet.',
    apply: 'Verteilung festlegen', since: 'Gültig seit', none: 'Bisher wurde keine Verteilung festgelegt.',
    next: 'Eine neue Regel gilt ab dem nächsten Start oder Fortsetzen einer Leistung und bleibt bis zur nächsten Änderung gültig.',
    invalid: 'Budget von 0 bis 1.000.000 € und mehr als 0 bis 10.000 Stunden mit höchstens zwei Nachkommastellen eingeben.'
  },
  ru: {
    title: 'Распределение накладных расходов', open: 'Ещё не задано', budget: 'Месячный бюджет накладных расходов (€ без НДС)',
    hours: 'Плановые продуктивные часы за месяц', unit: 'ч', hourly: 'за продуктивный час',
    budgetHelp: 'Например, аренда, постоянные расходы на электричество и страховка. Уже учтённые прямые затраты на труд и материалы сюда не входят.',
    help: 'Часы работы по заказам для всех мастеров за тот же месяц. Паузы, ожидание и сушка без участия мастера исключены.',
    apply: 'Утвердить распределение', since: 'Действует с', none: 'Правило распределения пока не задано.',
    next: 'Правило применяется со следующего старта или возобновления услуги и действует до следующего изменения.',
    invalid: 'Введите бюджет от 0 до 1 000 000 € и часы больше 0, до 10 000 включительно. Допустимы две цифры после запятой.'
  }
} as const;

function readInputs(budget: string, hours: string) {
  try {
    const budgetCents = parseMoneyInput(budget);
    const capacityHundredths = parseMoneyInput(hours);
    if (budgetCents > 100_000_000 || capacityHundredths < 1 || capacityHundredths > 1_000_000) return null;
    return { budgetCents, capacityHundredths };
  } catch { return null; }
}

function PolicyForm({ policy }: { policy: OverheadPolicy | null }) {
  const { locale, messages } = useLocalization();
  const m = texts[locale];
  const { send, feedback, retry } = useResponsibility();
  const [budget, setBudget] = useState('');
  const [hours, setHours] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const inputs = readInputs(budget, hours);
  return <form className="cost-overhead-form" onSubmit={event => {
    event.preventDefault();
    setInvalid(!inputs);
    if (!inputs) return;
    setSubmitted(true);
    void send({ action: 'cost-set-overhead', commandId: crypto.randomUUID(),
      expectedVersion: policy?.version ?? 0, ...inputs });
  }}>
    {policy ? <p className="cost-policy-current" role="status">
      <strong>{formatCurrency(policy.budgetCents / policy.capacityHundredths, locale)} {m.hourly}</strong>
      <span>{formatCurrency(policy.budgetCents / 100, locale)} / {formatNumber(policy.capacityHundredths / 100, locale)} {m.unit}
        {' · '}{m.since} {formatDate(policy.since, locale, {dateStyle:'medium', timeStyle:'short'})}</span>
    </p> : <p className="field-help">{m.none}</p>}
    <div className="cost-policy-inputs">
      <FormField label={m.budget} help={m.budgetHelp}>{(id, help) =>
        <TextInput id={id} aria-describedby={help} value={budget} onChange={e => { setBudget(e.target.value); setInvalid(false); }}
          inputMode="decimal" autoComplete="off" required />}</FormField>
      <FormField label={m.hours} help={m.help}>{(id, help) =>
        <TextInput id={id} aria-describedby={help} value={hours} onChange={e => { setHours(e.target.value); setInvalid(false); }}
          inputMode="decimal" autoComplete="off" required />}</FormField>
    </div>
    {inputs && <output>{formatCurrency(inputs.budgetCents / inputs.capacityHundredths, locale)} {m.hourly}</output>}
    <p className="field-help">{m.next}</p>
    <Button type="submit" disabled={feedback === 'pending' || feedback === 'unknown'}>{m.apply}</Button>
    {invalid && <p role="alert">{m.invalid}</p>}
    {submitted && feedback && feedback !== 'done' && <p role="status">
      {feedback === 'pending' ? messages.qSaving : feedback === 'unknown' ? messages.qUnknown : messages.qConflict}
      {feedback === 'unknown' && <Button type="button" onClick={() => void retry()}>{messages.retry}</Button>}
    </p>}
  </form>;
}

export function OverheadSettings() {
  const { locale, messages } = useLocalization();
  const [nonce, refresh] = useState(0);
  const { value, error } = usePickupRead<{policy: OverheadPolicy | null}>({action:'cost-overhead'}, {nonce});
  return <details className="panel cost-panel"><summary><span>{texts[locale].title}</span>{value && <small className="cost-setup-status" data-testid="overhead-coverage">
    {value.policy ? formatCurrency(value.policy.budgetCents/value.policy.capacityHundredths, locale)+' '+texts[locale].hourly : texts[locale].open}
  </small>}</summary>
    {error ? <Button onClick={() => refresh(n => n + 1)}>{messages.retry}</Button>
      : value ? <PolicyForm key={value.policy?.version ?? 0} policy={value.policy}/>
      : <p role="status">{messages.stateLoading}</p>}
  </details>;
}
