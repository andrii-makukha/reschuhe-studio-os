"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { Badge, Button, Checkbox, TextInput } from "@/components/ui/controls";
import { ConflictState, ErrorState, LoadingState, Toast } from "@/components/ui/states";
import { formatDate, formatDuration } from "@/localization/formatting";
import { useLocalization } from "@/localization/localization-provider";
import { useDocumentRequest } from "@/reception-documents/use-documents";
import type { TranslationKey } from "@/localization/dictionaries/german";
import { settingDefinition, type ProfileTiles, type SettingDefinition, type SettingValue, type SettingView } from "./settings-registry";
import { StructuredRow } from "./structured-settings";

/** F74: the rules are grouped by topic; the order inside a group follows the registry. */
const groups = [["settingGroupSecurity", ["security.", "access."]], ["settingGroupWorkday", ["workday."]], ["settingGroupShifts", ["shifts."]], ["settingGroupArbzg", ["arbzg."]],
  ["settingGroupReview", ["review."]], ["settingGroupRoles", ["roles."]], ["settingGroupIntake", ["intake.", "shelves."]], ["settingGroupRegister", ["register."]]] as const satisfies readonly (readonly [TranslationKey, readonly string[]])[];

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));

/** F73: "Studio rules" — every setting with its level, source, limits, default, last change and history. */
export function StudioRules({ only }: { only?: readonly string[] } = {}) {
  const { messages } = useLocalization();
  const request = useDocumentRequest("settings");
  const [views, setViews] = useState<SettingView[] | null>(null);
  const [failed, setFailed] = useState(false), [reload, setReload] = useState(0), [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    request({ action: "view" }).then(response => response.json()).then(({ data }) => { if (current) { setViews(data); setFailed(false); } })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [request, reload]);
  const replace = useCallback((next: SettingView) => setViews(list => list?.map(view => view.key === next.key ? next : view) ?? null), []);
  if (failed && !views) return <ErrorState title={messages.settingsLoadError} description={messages.settingsLoadErrorHelp} action={<Button variant="secondary" onClick={() => setReload(n => n + 1)}>{messages.retry}</Button>} />;
  if (!views) return <LoadingState title={messages.settingsLoading} description={messages.settingsRulesIntro} />;
  return <section className="panel studio-rules" aria-labelledby="studio-rules-title">
    <h2 id="studio-rules-title">{only ? messages.settingShelfCapacityLabel : messages.settingsTabRules}</h2>
    <p className="field-help">{only ? messages.settingShelfCapacityHelp : messages.settingsRulesIntro}</p>
    {groups.map(([title, prefixes]) => {
      const members = views.filter(view => prefixes.some(prefix => view.key.startsWith(prefix)) && (!only || only.some(prefix => view.key.startsWith(prefix))));
      if (!members.length) return null;
      return <section key={title} className="setting-group" aria-labelledby={`group-${title}`}>
        <h3 id={`group-${title}`} className="setting-group-title">{messages[title]}</h3>
        <ul className="setting-list">{members.map(view => {
          const type = settingDefinition(view.key)?.type, props = { view, onSaved: (next: SettingView) => { replace(next); setSaved(messages.settingSaved); }, onReload: () => setReload(n => n + 1) };
          return type === "profile-tiles" ? <ProfileTilesRow key={`${view.key}:${view.version}`} {...props} />
            : type === "integer" || type === "choice" ? <SettingRow key={`${view.key}:${view.version}`} {...props} /> : <StructuredRow key={`${view.key}:${view.version}`} {...props} />;
        })}</ul>
      </section>;
    })}
    <Toast message={saved} onDone={() => setSaved(null)} />
  </section>;
}

function SettingRow({ view, onSaved, onReload }: { view: SettingView; onSaved: (next: SettingView) => void; onReload: () => void }) {
  const { messages, locale } = useLocalization();
  const request = useDocumentRequest("settings");
  const definition = settingDefinition(view.key) as Extract<SettingDefinition, { type: "integer" | "choice" }>;
  const id = useId();
  const [draft, setDraft] = useState(String(view.value)), [error, setError] = useState<"range" | "conflict" | "failed" | null>(null), [busy, setBusy] = useState(false);
  const show = (value: SettingValue | null) => value === null ? messages.settingHistoryReset
    : definition.type === "integer" ? formatDuration(Number(value), definition.unit === "minutes" ? "minute" : definition.unit === "hours" ? "hour" : "day", locale)
    : choiceLabel(definition.options.find(option => option.value === value)?.labelKey, value);
  const choiceLabel = (key: TranslationKey | undefined, value: SettingValue) => key ? messages[key] : String(value);
  const parsed = definition.type === "integer" ? Number(draft) : draft;
  const inRange = definition.type !== "integer" || (draft.trim() !== "" && Number.isInteger(parsed) && Number(parsed) >= definition.min && Number(parsed) <= definition.max);
  async function save(value: SettingValue | null) {
    if (busy) return;
    if (value !== null && !inRange) { setError("range"); return; }
    setBusy(true); setError(null);
    try {
      const { data } = await (await request({ action: "change", key: view.key, value, expectedVersion: view.version, commandId: crypto.randomUUID() })).json();
      setDraft(String(data.value)); onSaved(data);
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "";
      setError(code === "CONFLICT" ? "conflict" : code === "INVALID_INPUT" ? "range" : "failed");
    } finally { setBusy(false); }
  }
  const range = definition.type === "integer" ? { min: definition.min, max: definition.max } : null;
  const source = view.source === "default" ? messages.settingSourceDefault : view.source === "network" ? messages.settingSourceNetwork : messages.settingSourceStudio;
  return <li className="setting-row" data-testid={`setting-${view.key}`} data-source={view.source}>
    <div className="setting-head">
      <h3 id={`${id}-label`}>{messages[definition.labelKey]}</h3>
      <span className="setting-badges"><Badge tone="info">{definition.level === "network" ? messages.settingLevelNetwork : messages.settingLevelStudio}</Badge><Badge tone={view.source === "default" ? "neutral" : "success"}>{source}</Badge></span>
    </div>
    <p className="field-help" id={`${id}-help`}>{messages[definition.helpKey]}</p>
    <form className="setting-control" noValidate onSubmit={event => { event.preventDefault(); void save(definition.type === "integer" ? Number(draft) : draft); }}>
      {definition.type === "integer"
        ? <label className="setting-number"><span className="sr-only">{messages[definition.labelKey]}</span>
          <TextInput id={`${id}-value`} type="number" inputMode="numeric" min={definition.min} max={definition.max} step={1} value={draft} disabled={!view.editable || busy}
            aria-describedby={`${id}-help ${id}-meta${error === "range" ? ` ${id}-error` : ""}`} aria-invalid={error === "range" || undefined}
            onChange={event => { setDraft(event.target.value); setError(null); }} />
          <span aria-hidden="true">{definition.unit === "minutes" ? messages.settingUnitMinutes : definition.unit === "hours" ? messages.settingUnitHours : messages.settingUnitDays}</span></label>
        : <fieldset className="choice-group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-help ${id}-meta`} disabled={!view.editable || busy}>
          {definition.options.map(option => <label key={option.value}><input type="radio" name={`${id}-choice`} value={option.value} checked={draft === option.value}
            onChange={() => { setDraft(option.value); setError(null); }} /><span>{messages[option.labelKey]}</span></label>)}
        </fieldset>}
      {view.editable && <Button type="submit" disabled={busy || draft === String(view.value)}>{messages.settingSave}</Button>}
      {view.editable && view.source !== "default" && <Button type="button" variant="ghost" disabled={busy} onClick={() => void save(null)}>{messages.settingReset}</Button>}
    </form>
    {error === "range" && range && <p className="field-error" id={`${id}-error`} role="alert">{fill(messages.settingRangeError, range)}</p>}
    {error === "conflict" && <ConflictState onRefresh={() => { setError(null); onReload(); }} />}
    {error === "failed" && <p className="field-error" role="alert">{messages.settingSaveFailed}</p>}
    <p className="setting-meta" id={`${id}-meta`}>
      {fill(messages.settingDefaultIs, { value: show(definition.defaultValue) })}
      {range && <> · {fill(messages.settingAllowed, range)}</>}
      {" · "}{view.changedAt && view.changedBy ? fill(messages.settingChanged, { name: view.changedBy, time: formatDate(view.changedAt, locale, { dateStyle: "short", timeStyle: "short" }) }) : messages.settingNeverChanged}
      {!view.editable && <> · {messages.settingReadOnly}</>}
    </p>
    <p className="field-help setting-effect">{messages[definition.effectKey]}</p>
    {view.history.length > 0 && <details className="setting-history"><summary>{fill(messages.settingHistory, { n: view.history.length })}</summary>
      <ol>{view.history.map(entry => <li key={entry.version}>
        <time dateTime={new Date(entry.changedAt).toISOString()}>{formatDate(entry.changedAt, locale, { dateStyle: "short", timeStyle: "short" })}</time>
        {" · "}{entry.changedBy}: {entry.version === 1 ? show(definition.defaultValue) : show(entry.previous)} → {show(entry.value)}
      </li>)}</ol>
    </details>}
  </li>;
}

/** F78: which profiles the sign-in screen shows, in which order. Up and down move a person; the box hides the tile. */
function ProfileTilesRow({ view, onSaved, onReload }: { view: SettingView; onSaved: (next: SettingView) => void; onReload: () => void }) {
  const { messages, locale } = useLocalization();
  const request = useDocumentRequest("settings");
  const definition = settingDefinition(view.key)!;
  const people = view.people ?? [], value = view.value as ProfileTiles;
  const ordered = () => { const position = new Map(value.order.map((id, index) => [id, index])); return [...people].sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity) || people.indexOf(a) - people.indexOf(b)).map(person => person.id); };
  const [order, setOrder] = useState(ordered), [hidden, setHidden] = useState(() => new Set(value.hidden.filter(id => people.some(person => person.id === id))));
  const [error, setError] = useState<"conflict" | "failed" | null>(null), [busy, setBusy] = useState(false);
  const name = (id: string) => people.find(person => person.id === id)?.name ?? "—";
  const changed = JSON.stringify(order) !== JSON.stringify(ordered()) || [...hidden].sort().join() !== value.hidden.filter(id => people.some(person => person.id === id)).sort().join();
  const move = (index: number, by: -1 | 1) => setOrder(list => { const next = [...list]; [next[index], next[index + by]] = [next[index + by]!, next[index]!]; return next; });
  async function save(next: ProfileTiles | null) {
    if (busy) return;
    setBusy(true); setError(null);
    try { const { data } = await (await request({ action: "change", key: view.key, value: next, expectedVersion: view.version, commandId: crypto.randomUUID() })).json(); onSaved(data); }
    catch (caught) { setError(caught instanceof Error && caught.message === "CONFLICT" ? "conflict" : "failed"); }
    finally { setBusy(false); }
  }
  return <li className="setting-row" data-testid={`setting-${view.key}`} data-source={view.source}>
    <div className="setting-head"><h3 id="profile-tiles-label">{messages[definition.labelKey]}</h3>
      <span className="setting-badges"><Badge tone="info">{messages.settingLevelStudio}</Badge><Badge tone={view.source === "default" ? "neutral" : "success"}>{view.source === "default" ? messages.settingSourceDefault : messages.settingSourceStudio}</Badge></span></div>
    <p className="field-help">{messages[definition.helpKey]}</p>
    <ol className="tile-order" aria-labelledby="profile-tiles-label">{order.map((id, index) => <li key={id} data-hidden={hidden.has(id) || undefined}>
      <span className="tile-order-name">{name(id)}</span>
      <Checkbox label={messages.settingTilesShow} aria-label={`${messages.settingTilesShow}: ${name(id)}`} checked={!hidden.has(id)} disabled={!view.editable || busy} onChange={event => setHidden(set => { const next = new Set(set); if (event.target.checked) next.delete(id); else next.add(id); return next; })} />
      {view.editable && <span className="tile-order-moves">
        <Button variant="ghost" disabled={busy || index === 0} aria-label={fill(messages.settingTilesUp, { name: name(id) })} onClick={() => move(index, -1)}>↑</Button>
        <Button variant="ghost" disabled={busy || index === order.length - 1} aria-label={fill(messages.settingTilesDown, { name: name(id) })} onClick={() => move(index, 1)}>↓</Button>
      </span>}
    </li>)}</ol>
    {view.editable && <div className="setting-control">
      <Button disabled={busy || !changed} onClick={() => void save({ order, hidden: [...hidden].sort() })}>{messages.settingSave}</Button>
      {view.source !== "default" && <Button variant="ghost" disabled={busy} onClick={() => void save(null)}>{messages.settingReset}</Button>}
    </div>}
    {error === "conflict" && <ConflictState onRefresh={() => { setError(null); onReload(); }} />}
    {error === "failed" && <p className="field-error" role="alert">{messages.settingSaveFailed}</p>}
    <p className="setting-meta">{fill(messages.settingTilesSummary, { shown: order.length - hidden.size, total: order.length })}
      {" · "}{view.changedAt && view.changedBy ? fill(messages.settingChanged, { name: view.changedBy, time: formatDate(view.changedAt, locale, { dateStyle: "short", timeStyle: "short" }) }) : messages.settingNeverChanged}
      {!view.editable && <> · {messages.settingReadOnly}</>}</p>
    <p className="field-help setting-effect">{messages[definition.effectKey]}</p>
  </li>;
}
