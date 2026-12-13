"use client";

import { useId, useState, type ReactNode } from "react";
import { Badge, Button, Checkbox, Select, TextInput } from "@/components/ui/controls";
import { ConflictState } from "@/components/ui/states";
import { formatDate } from "@/localization/formatting";
import { useLocalization } from "@/localization/localization-provider";
import type { Dictionary } from "@/localization/dictionaries/german";
import { useDocumentRequest } from "@/reception-documents/use-documents";
import { berlinDate } from "@/shifts/berlin-calendar";
import { holidaysOf, type ClosedDay, type HolidayCode, type HolidaySettings, type WeekHours } from "@/shifts/work-calendar";
import { shoeTypes } from "@/order-workspace/shoe-presets";
import { shelfZones } from "@/pickup/reception-shelves";
import { MAX_SHELF_PAIRS, rateSizes, shelfLimit, type RateMap, type RateSize, type ShelfCapacity } from "@/intake/intake-rules";
import {
  builtInReasons, deputyRights, settingDefinition, validSettingValue,
  type Deputy, type DeputyRight, type ManagerAbsence, type OvertimeReason, type SettingDefinition, type SettingValue, type SettingView, type WeeklyTime,
} from "./settings-registry";

type Structured = Exclude<SettingDefinition, { type: "integer" | "choice" | "profile-tiles" }>;
type Person = NonNullable<SettingView["people"]>[number];
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
export const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const parseClock = (text: string) => { const [hours, minutes] = text.split(":").map(Number); return Number.isInteger(hours) && Number.isInteger(minutes) ? hours! * 60 + minutes! : NaN; };
/** Monday first: 2024-01-01 was a Monday. */
export const weekdayName = (index: number, locale: string, width: "short" | "long" = "short") =>
  new Intl.DateTimeFormat(locale, { weekday: width, timeZone: "UTC" }).format(Date.UTC(2024, 0, 1 + index));
export const holidayName = (code: HolidayCode, messages: Dictionary) => messages[`holiday_${code.replaceAll("-", "_")}` as keyof Dictionary];
export const reasonLabel = (reason: OvertimeReason, messages: Dictionary) => reason.label ?? messages[`reason_${reason.code}` as keyof Dictionary] ?? reason.code;

/** A one-line description of a value, for the default, the history and the read-only view. */
export function describeValue(definition: Structured, value: SettingValue, messages: Dictionary, locale: string, people: readonly Person[] = []): string {
  const name = (id: string) => people.find(person => person.id === id)?.name ?? "—";
  switch (definition.type) {
    case "week-hours": return (value as WeekHours).map((day, index) => day ? `${weekdayName(index, locale)} ${clock(day.start)}–${clock(day.end)}` : null).filter(Boolean).join(", ");
    case "holidays": { const holidays = value as HolidaySettings; return fill(messages.settingHolidaysSummary, { off: holidays.off.length, years: holidays.confirmed.join(", ") || "—" }); }
    case "closed-days": return fill(messages.settingClosedSummary, { n: (value as readonly ClosedDay[]).length });
    case "reasons": return (value as readonly OvertimeReason[]).map(reason => reasonLabel(reason, messages)).join(", ");
    case "weekly-time": { const at = value as WeeklyTime; return `${weekdayName(at.day - 1, locale, "long")} ${clock(at.time)}`; }
    case "time": return clock(value as number);
    case "deputies": return (value as readonly Deputy[]).map(deputy => name(deputy.employeeId)).join(", ") || messages.settingDeputiesNone;
    case "absences": return fill(messages.settingAbsencesSummary, { n: (value as readonly ManagerAbsence[]).length });
    case "rate-map": { const map = value as RateMap; return rateSizes.map(size => `${size}: ${shoeTypes.filter(type => map.types[type.key] === size).map(type => type[locale === "ru" ? "ru" : "de"]).join(", ") || "—"}`).join(" · ") + " · " + fill(messages.settingRateChildSummary, { size: map.childMaxSize }); }
    case "shelf-capacity": { const capacity = value as ShelfCapacity; return fill(messages.settingShelfSummary, { n: capacity.standard, other: Object.keys(capacity.shelves).length }); }
  }
}

/** F74: a studio rule whose value is more than one number or choice. Same shell as the other rows: level, source, default, history. */
export function StructuredRow({ view, onSaved, onReload }: { view: SettingView; onSaved: (next: SettingView) => void; onReload: () => void }) {
  const { messages, locale } = useLocalization();
  const request = useDocumentRequest("settings");
  const definition = settingDefinition(view.key) as Structured;
  const id = useId();
  const [draft, setDraft] = useState<SettingValue>(view.value), [error, setError] = useState<"invalid" | "conflict" | "failed" | null>(null), [busy, setBusy] = useState(false);
  const changed = JSON.stringify(draft) !== JSON.stringify(view.value), people = view.people ?? [];
  const show = (value: SettingValue | null) => value === null ? messages.settingHistoryReset : describeValue(definition, value, messages, locale, people);
  async function save(value: SettingValue | null) {
    if (busy) return;
    if (value !== null && !validSettingValue(definition, value)) { setError("invalid"); return; }
    setBusy(true); setError(null);
    try { const { data } = await (await request({ action: "change", key: view.key, value, expectedVersion: view.version, commandId: crypto.randomUUID() })).json(); onSaved(data); }
    catch (caught) { const code = caught instanceof Error ? caught.message : ""; setError(code === "CONFLICT" ? "conflict" : code === "INVALID_INPUT" ? "invalid" : "failed"); }
    finally { setBusy(false); }
  }
  const edit = (next: SettingValue) => { setDraft(next); setError(null); };
  const disabled = !view.editable || busy;
  const editor: Record<Structured["type"], () => ReactNode> = {
    "week-hours": () => <WeekHoursEditor value={draft as WeekHours} disabled={disabled} onChange={edit} />,
    holidays: () => <HolidaysEditor value={draft as HolidaySettings} disabled={disabled} onChange={edit} />,
    "closed-days": () => <ClosedDaysEditor value={draft as readonly ClosedDay[]} disabled={disabled} onChange={edit} />,
    reasons: () => <ReasonsEditor value={draft as readonly OvertimeReason[]} disabled={disabled} onChange={edit} />,
    "weekly-time": () => <WeeklyTimeEditor value={draft as WeeklyTime} disabled={disabled} onChange={edit} labelledBy={`${id}-label`} />,
    time: () => <TimeField label={messages[definition.labelKey]} value={draft as number} disabled={disabled} onChange={edit} />,
    deputies: () => <DeputiesEditor value={draft as readonly Deputy[]} people={people} disabled={disabled} onChange={edit} />,
    absences: () => <AbsencesEditor value={draft as readonly ManagerAbsence[]} people={people} disabled={disabled} onChange={edit} />,
    "rate-map": () => <RateMapEditor value={draft as RateMap} disabled={disabled} onChange={edit} />,
    "shelf-capacity": () => <ShelfCapacityEditor value={draft as ShelfCapacity} disabled={disabled} onChange={edit} />,
  };
  return <li className="setting-row" data-testid={`setting-${view.key}`} data-source={view.source}>
    <div className="setting-head">
      <h3 id={`${id}-label`}>{messages[definition.labelKey]}</h3>
      <span className="setting-badges"><Badge tone="info">{messages.settingLevelStudio}</Badge><Badge tone={view.source === "default" ? "neutral" : "success"}>{view.source === "default" ? messages.settingSourceDefault : messages.settingSourceStudio}</Badge></span>
    </div>
    <p className="field-help" id={`${id}-help`}>{messages[definition.helpKey]}</p>
    <div className="structured-editor" role="group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-help`}>{editor[definition.type]()}</div>
    {view.editable && <div className="setting-control">
      <Button disabled={busy || !changed} onClick={() => void save(draft)}>{messages.settingSave}</Button>
      {changed && <Button variant="ghost" disabled={busy} onClick={() => edit(view.value)}>{messages.settingUndo}</Button>}
      {view.source !== "default" && <Button variant="ghost" disabled={busy} onClick={() => void save(null)}>{messages.settingReset}</Button>}
    </div>}
    {error === "invalid" && <p className="field-error" role="alert">{messages.settingStructuredError}</p>}
    {error === "conflict" && <ConflictState onRefresh={() => { setError(null); onReload(); }} />}
    {error === "failed" && <p className="field-error" role="alert">{messages.settingSaveFailed}</p>}
    <p className="setting-meta">
      {fill(messages.settingDefaultIs, { value: show(definition.defaultValue as SettingValue) })}
      {" · "}{view.changedAt && view.changedBy ? fill(messages.settingChanged, { name: view.changedBy, time: formatDate(view.changedAt, locale, { dateStyle: "short", timeStyle: "short" }) }) : messages.settingNeverChanged}
      {!view.editable && <> · {messages.settingReadOnly}</>}
    </p>
    <p className="field-help setting-effect">{messages[definition.effectKey]}</p>
    {view.history.length > 0 && <details className="setting-history"><summary>{fill(messages.settingHistory, { n: view.history.length })}</summary>
      <ol>{view.history.map(entry => <li key={entry.version}>
        <time dateTime={new Date(entry.changedAt).toISOString()}>{formatDate(entry.changedAt, locale, { dateStyle: "short", timeStyle: "short" })}</time>
        {" · "}{entry.changedBy}: {entry.version === 1 ? show(definition.defaultValue as SettingValue) : show(entry.previous)} → {show(entry.value)}
      </li>)}</ol>
    </details>}
  </li>;
}

function TimeField({ label, value, disabled, onChange }: { label: string; value: number; disabled: boolean; onChange: (minutes: number) => void }) {
  return <label className="setting-time"><span className="sr-only">{label}</span>
    <TextInput type="time" step={300} value={clock(value)} disabled={disabled} onChange={event => { const minutes = parseClock(event.target.value); if (!Number.isNaN(minutes)) onChange(minutes); }} /></label>;
}

function WeekHoursEditor({ value, disabled, onChange }: { value: WeekHours; disabled: boolean; onChange: (next: WeekHours) => void }) {
  const { messages, locale } = useLocalization();
  const set = (index: number, day: WeekHours[number]) => onChange(value.map((item, at) => at === index ? day : item));
  return <ul className="week-hours">{value.map((day, index) => {
    const name = weekdayName(index, locale, "long");
    return <li key={index} data-off={!day || undefined}>
      <Checkbox label={name} checked={!!day} disabled={disabled} onChange={event => set(index, event.target.checked ? { start: 8 * 60, end: 17 * 60 } : null)} />
      {day ? <span className="week-hours-times">
        <TimeField label={`${name}: ${messages.settingHoursFrom}`} value={day.start} disabled={disabled} onChange={start => set(index, { ...day, start })} />
        <span aria-hidden="true">–</span>
        <TimeField label={`${name}: ${messages.settingHoursUntil}`} value={day.end} disabled={disabled} onChange={end => set(index, { ...day, end })} />
      </span> : <span className="setting-meta">{messages.settingHoursOff}</span>}
    </li>;
  })}</ul>;
}

function HolidaysEditor({ value, disabled, onChange }: { value: HolidaySettings; disabled: boolean; onChange: (next: HolidaySettings) => void }) {
  const { messages, locale } = useLocalization();
  const year = new Date().getFullYear();
  const toggle = (code: HolidayCode, on: boolean) => onChange({ ...value, off: on ? value.off.filter(item => item !== code) : [...value.off, code] });
  const confirm = (target: number, yes: boolean) => onChange({ ...value, confirmed: yes ? [...value.confirmed, target].sort() : value.confirmed.filter(item => item !== target) });
  return <div className="holiday-years">{[year, year + 1].map(target => <section key={target} aria-label={String(target)}>
    <h4>{target}</h4>
    <Checkbox label={fill(messages.settingHolidaysConfirm, { year: target })} checked={value.confirmed.includes(target)} disabled={disabled} onChange={event => confirm(target, event.target.checked)} />
    <ul className="holiday-list">{holidaysOf(target, value).map(holiday => <li key={holiday.code}>
      <Checkbox label={`${formatDate(Date.parse(holiday.date + "T12:00:00Z"), locale, { weekday: "short", day: "2-digit", month: "2-digit" })} · ${holidayName(holiday.code, messages)}`}
        checked={holiday.on} disabled={disabled} onChange={event => toggle(holiday.code, event.target.checked)} />
      {!holiday.official && <Badge tone="warning">{messages.settingHolidayUnofficial}</Badge>}
    </li>)}</ul>
  </section>)}</div>;
}

function ClosedDaysEditor({ value, disabled, onChange }: { value: readonly ClosedDay[]; disabled: boolean; onChange: (next: readonly ClosedDay[]) => void }) {
  const { messages } = useLocalization();
  const set = (index: number, day: ClosedDay) => onChange(value.map((item, at) => at === index ? day : item));
  return <div className="closed-days">
    {value.length === 0 && <p className="setting-meta">{messages.settingClosedEmpty}</p>}
    <ul>{value.map((day, index) => <li key={index}>
      <label><span className="sr-only">{messages.settingClosedDate}</span><TextInput type="date" value={day.date} disabled={disabled} onChange={event => set(index, { ...day, date: event.target.value })} /></label>
      <label><span className="sr-only">{messages.settingClosedName}</span><TextInput value={day.label} maxLength={80} placeholder={messages.settingClosedName} disabled={disabled} onChange={event => set(index, { ...day, label: event.target.value })} /></label>
      <Checkbox label={messages.settingClosedShort} checked={day.end !== null} disabled={disabled} onChange={event => set(index, { ...day, end: event.target.checked ? 12 * 60 : null })} />
      {day.end !== null && <TimeField label={messages.settingClosedEnd} value={day.end} disabled={disabled} onChange={end => set(index, { ...day, end })} />}
      <Button variant="ghost" disabled={disabled} aria-label={fill(messages.settingRemoveRow, { item: day.date || day.label })} onClick={() => onChange(value.filter((_, at) => at !== index))}>{messages.settingRemove}</Button>
    </li>)}</ul>
    <Button variant="secondary" disabled={disabled} onClick={() => onChange([...value, { date: "", label: "", end: null }])}>{messages.settingClosedAdd}</Button>
  </div>;
}

function ReasonsEditor({ value, disabled, onChange }: { value: readonly OvertimeReason[]; disabled: boolean; onChange: (next: readonly OvertimeReason[]) => void }) {
  const { messages } = useLocalization();
  const add = () => { let n = value.length + 1; while (value.some(reason => reason.code === `own-${n}`)) n++; onChange([...value, { code: `own-${n}`, label: "" }]); };
  const missing = builtInReasons.filter(code => !value.some(reason => reason.code === code));
  return <div className="reason-list"><ul>{value.map((reason, index) => <li key={reason.code}>
    {reason.label === null ? <span className="reason-builtin">{reasonLabel(reason, messages)}</span>
      : <label><span className="sr-only">{messages.settingReasonText}</span><TextInput value={reason.label} maxLength={60} disabled={disabled}
        onChange={event => onChange(value.map((item, at) => at === index ? { ...item, label: event.target.value } : item))} /></label>}
    {reason.code !== "other" && <Button variant="ghost" disabled={disabled} aria-label={fill(messages.settingRemoveRow, { item: reasonLabel(reason, messages) || reason.code })} onClick={() => onChange(value.filter((_, at) => at !== index))}>{messages.settingRemove}</Button>}
  </li>)}</ul>
    <span className="setting-control">
      <Button variant="secondary" disabled={disabled} onClick={add}>{messages.settingReasonAdd}</Button>
      {missing.map(code => <Button key={code} variant="ghost" disabled={disabled} onClick={() => onChange([...value, { code, label: null }])}>+ {messages[`reason_${code}`]}</Button>)}
    </span>
  </div>;
}

function WeeklyTimeEditor({ value, disabled, onChange, labelledBy }: { value: WeeklyTime; disabled: boolean; onChange: (next: WeeklyTime) => void; labelledBy: string }) {
  const { messages, locale } = useLocalization();
  return <span className="setting-control">
    <label><span className="sr-only">{messages.settingWeekday}</span>
      <Select value={value.day} disabled={disabled} aria-describedby={labelledBy} onChange={event => onChange({ ...value, day: Number(event.target.value) })}>
        {Array.from({ length: 7 }, (_, index) => <option key={index} value={index + 1}>{weekdayName(index, locale, "long")}</option>)}
      </Select></label>
    <TimeField label={messages.settingTime} value={value.time} disabled={disabled} onChange={time => onChange({ ...value, time })} />
  </span>;
}

function DeputiesEditor({ value, people, disabled, onChange }: { value: readonly Deputy[]; people: readonly Person[]; disabled: boolean; onChange: (next: readonly Deputy[]) => void }) {
  const { messages } = useLocalization();
  const candidates = people.filter(person => !person.manager);
  const rightsOf = (id: string) => value.find(deputy => deputy.employeeId === id)?.rights ?? [];
  const set = (id: string, rights: readonly DeputyRight[]) => onChange(rights.length
    ? (value.some(deputy => deputy.employeeId === id) ? value.map(deputy => deputy.employeeId === id ? { ...deputy, rights } : deputy) : [...value, { employeeId: id, rights }])
    : value.filter(deputy => deputy.employeeId !== id));
  if (!candidates.length) return <p className="setting-meta">{messages.settingDeputiesNoCandidates}</p>;
  return <ul className="deputy-list">{candidates.map(person => {
    const rights = rightsOf(person.id);
    return <li key={person.id}>
      <Checkbox label={person.name} checked={rights.length > 0} disabled={disabled} onChange={event => set(person.id, event.target.checked ? ["overtime", "corrections"] : [])} />
      {rights.length > 0 && <fieldset className="deputy-rights"><legend className="sr-only">{`${messages.settingDeputyRights}: ${person.name}`}</legend>
        {deputyRights.map(right => <Checkbox key={right} label={messages[`deputyRight_${right.replaceAll("-", "_")}` as keyof Dictionary]} checked={rights.includes(right)} disabled={disabled}
          onChange={event => set(person.id, event.target.checked ? [...rights, right] : rights.filter(item => item !== right))} />)}
      </fieldset>}
    </li>;
  })}</ul>;
}

function AbsencesEditor({ value, people, disabled, onChange }: { value: readonly ManagerAbsence[]; people: readonly Person[]; disabled: boolean; onChange: (next: readonly ManagerAbsence[]) => void }) {
  const { messages } = useLocalization();
  const managers = people.filter(person => person.manager);
  const set = (index: number, absence: ManagerAbsence) => onChange(value.map((item, at) => at === index ? absence : item));
  return <div className="closed-days">
    {value.length === 0 && <p className="setting-meta">{messages.settingAbsencesEmpty}</p>}
    <ul>{value.map((absence, index) => <li key={index}>
      <label><span className="sr-only">{messages.settingAbsencePerson}</span><Select value={absence.employeeId} disabled={disabled} onChange={event => set(index, { ...absence, employeeId: event.target.value })}>
        {managers.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</Select></label>
      <label>{messages.settingAbsenceFrom} <TextInput type="date" value={absence.from} disabled={disabled} onChange={event => set(index, { ...absence, from: event.target.value })} /></label>
      <label>{messages.settingAbsenceTo} <TextInput type="date" value={absence.to} disabled={disabled} onChange={event => set(index, { ...absence, to: event.target.value })} /></label>
      <label><span className="sr-only">{messages.settingClosedName}</span><TextInput value={absence.label} maxLength={80} placeholder={messages.settingAbsenceLabel} disabled={disabled} onChange={event => set(index, { ...absence, label: event.target.value })} /></label>
      <Button variant="ghost" disabled={disabled} aria-label={fill(messages.settingRemoveRow, { item: absence.label || absence.from })} onClick={() => onChange(value.filter((_, at) => at !== index))}>{messages.settingRemove}</Button>
    </li>)}</ul>
    {managers.length > 0 && <Button variant="secondary" disabled={disabled} onClick={() => { const today = berlinDate(Date.now()); onChange([...value, { employeeId: managers[0]!.id, from: today, to: today, label: "" }]); }}>{messages.settingAbsenceAdd}</Button>}
  </div>;
}

/** F65: one rate (S, M, L) per shoe type, chosen with radio buttons, and the largest EU size proposed as S. */
function RateMapEditor({ value, disabled, onChange }: { value: RateMap; disabled: boolean; onChange: (next: RateMap) => void }) {
  const { messages, locale } = useLocalization();
  return <div className="rate-map">
    <ul className="rate-map-list">{shoeTypes.map(type => {
      const name = type[locale === "ru" ? "ru" : "de"];
      return <li key={type.key}><fieldset disabled={disabled}><legend>{name}</legend>
        {rateSizes.map(size => <label key={size}><input type="radio" name={`rate-${type.key}`} value={size} checked={value.types[type.key] === size}
          onChange={() => onChange({ ...value, types: { ...value.types, [type.key]: size as RateSize } })} /><span>{size}</span></label>)}
      </fieldset></li>;
    })}</ul>
    <label className="setting-number"><span>{messages.settingRateChildLabel}</span>
      <TextInput type="number" inputMode="decimal" min={16} max={40} step={0.5} value={String(value.childMaxSize)} disabled={disabled}
        onChange={event => { const size = Number(event.target.value); if (Number.isFinite(size)) onChange({ ...value, childMaxSize: size }); }} /></label>
  </div>;
}

/** F65: pairs per shelf; a shelf left at the standard keeps following it. A full shelf is never proposed at intake. */
function ShelfCapacityEditor({ value, disabled, onChange }: { value: ShelfCapacity; disabled: boolean; onChange: (next: ShelfCapacity) => void }) {
  const { messages } = useLocalization();
  const set = (shelf: string, text: string) => {
    const pairs = Number(text), shelves = { ...value.shelves };
    if (text === "" || pairs === value.standard) delete shelves[shelf]; else if (Number.isInteger(pairs)) shelves[shelf] = pairs; else return;
    onChange({ ...value, shelves });
  };
  return <div className="shelf-capacity">
    <label className="setting-number"><span>{messages.settingShelfStandard}</span>
      <TextInput type="number" inputMode="numeric" min={1} max={MAX_SHELF_PAIRS} step={1} value={String(value.standard)} disabled={disabled}
        onChange={event => { const pairs = Number(event.target.value); if (Number.isInteger(pairs)) onChange({ ...value, standard: pairs }); }} /></label>
    {shelfZones.map(zone => <fieldset key={zone.id} className="shelf-capacity-zone" disabled={disabled}><legend>{messages[zone.label]} · {messages[zone.location]}</legend>
      <ul>{zone.numbers.map(shelf => <li key={shelf}><label><span>{shelf}</span>
        <TextInput type="number" inputMode="numeric" min={0} max={MAX_SHELF_PAIRS} step={1} value={String(shelfLimit(value, shelf))} aria-label={fill(messages.settingShelfPairs, { shelf })}
          data-changed={shelf in value.shelves || undefined} onChange={event => set(shelf, event.target.value)} /></label></li>)}</ul>
    </fieldset>)}
  </div>;
}
