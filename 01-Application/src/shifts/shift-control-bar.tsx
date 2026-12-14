"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CustomerWorkspaceLink as Link } from "@/customer-workspace/customer-workspace-link";
import { Button, Dialog, Select, TextInput } from "@/components/ui/controls";
import { useLocalization } from "@/localization/localization-provider";
import type { Dictionary } from "@/localization/dictionaries/german";
import { useStaffAccess } from "@/staff-access/access-provider";
import { reasonLabel } from "@/settings/structured-settings";
import type { OvertimeCase, ShiftControlView } from "./control-contract";
import type { ShiftState } from "./shift-contract";
import "./shifts.css";
import { SHIFT_CHANGED, announceShiftChange } from "./shift-events";

interface ControlState { version: number; state: ShiftState; since: number | null; control: ShiftControlView }
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
export const berlinClock = (at: number, locale: string) => new Intl.DateTimeFormat(locale, { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);

/** POST to the shifts API with the session's CSRF token; resolves the data or throws the error code. */
export function useShiftRequest() {
  const { session } = useStaffAccess();
  const csrf = session?.csrfToken;
  return useCallback(async <T,>(body: object): Promise<T> => {
    const response = await fetch("/api/shifts/clock", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf ?? "" }, body: JSON.stringify(body) });
    const json = await response.json().catch(() => null) as { ok?: boolean; data?: T; error?: string } | null;
    if (!json?.ok) throw new Error(json?.error ?? "UNAVAILABLE");
    return json.data as T;
  }, [csrf]);
}

/** F74 §3.3: a short tone through Web Audio (no files, no dependencies). A blocked audio context stays silent. */
function playWarning() {
  try {
    const context = new AudioContext(), gain = context.createGain();
    gain.connect(context.destination); gain.gain.value = 0.08;
    [0, 0.28].forEach(offset => { const tone = context.createOscillator(); tone.frequency.value = 880; tone.connect(gain); tone.start(context.currentTime + offset); tone.stop(context.currentTime + offset + 0.18); });
    window.setTimeout(() => void context.close(), 1000);
  } catch { /* Sound is an extra; the window itself carries the warning. */ }
}

/**
 * F74 in the shell, on every screen: "shift not started", the warning before the automatic close (with the studio's sound
 * setting), the overtime request, the notice after an automatic close and the leadership's answers. Polls the light "control" read.
 */
export function ShiftControlBar() {
  const { messages: m, locale } = useLocalization();
  const { session, hasPermission, transportSuspended } = useStaffAccess();
  const request = useShiftRequest();
  const [current, setCurrent] = useState<ControlState | null>(null), [now, setNow] = useState(0), [revision, setRevision] = useState(0);
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({}), [requesting, setRequesting] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const context = session?.contextId;
  const reload = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    if (!context || transportSuspended || !hasPermission("shifts:self")) return;
    let active = true;
    const read = () => { if (!document.hidden) request<ControlState>({ action: "control" }).then(data => { if (active) { setCurrent(data); setNow(Date.now()); } }).catch(() => { /* The next pass retries. */ }); };
    read();
    const poll = window.setInterval(read, 20_000), tick = window.setInterval(() => setNow(Date.now()), 15_000);
    window.addEventListener("focus", read); window.addEventListener(SHIFT_CHANGED, read); document.addEventListener("visibilitychange", read);
    return () => { active = false; clearInterval(poll); clearInterval(tick); window.removeEventListener("focus", read); window.removeEventListener(SHIFT_CHANGED, read); document.removeEventListener("visibilitychange", read); };
  }, [context, transportSuspended, hasPermission, request, revision]);
  // Wake exactly at the warning and at the close, not only on the next poll.
  const due = current?.control.due ?? null, warnAt = due ? due.at - (current?.control.warningMinutes ?? 5) * 60_000 : null;
  useEffect(() => {
    if (!due || warnAt === null) return;
    const timers = [warnAt, due.at + 1000].map(at => at - Date.now()).filter(delay => delay > 0 && delay < 2 ** 31 - 1)
      .map(delay => window.setTimeout(() => { setNow(Date.now()); if (Date.now() >= due.at) reload(); }, delay));
    return () => timers.forEach(clearTimeout);
  }, [due, warnAt, reload]);
  const warning = !!current && current.state !== "off" && !!due && warnAt !== null && now >= warnAt && now < due.at && !dismissed[`warn:${due.at}`];
  const sounded = useRef<number | null>(null);
  useEffect(() => {
    if (warning && current?.control.sound && sounded.current !== due!.at) { sounded.current = due!.at; playWarning(); }
  }, [warning, current, due]);
  if (!current) return null;
  const { control, state } = current, dismiss = (key: string) => setDismissed(value => ({ ...value, [key]: true }));
  async function shift(action: "start" | "end") {
    if (busy || !current) return;
    setBusy(true); setError(null);
    try { await request({ action, expectedVersion: current.version, commandId: crypto.randomUUID() }); reload(); announceShiftChange(); }
    catch (caught) { setError(caught instanceof Error && caught.message === "ACTIVE_SERVICE" ? m.shActive : m.shConflict); reload(); }
    finally { setBusy(false); }
  }
  const requests = control.cases.filter(item => item.origin === "request" || item.origin === "extension");
  const pending = requests.find(item => item.status === "pending"), answered = [...requests].reverse().find(item => item.status !== "pending");
  const today = control.today, notStarted = state === "off" && today.workday && today.end !== null && now < today.end && !dismissed[`start:${today.start}`];
  const late = notStarted && today.start !== null && now >= today.start + control.startReminderMinutes * 60_000;
  const offHours = state !== "off" && control.plan?.kind !== "workday" && !pending && !requests.some(item => item.status !== "rejected");
  const closure = state === "off" ? control.lastClosure : null;
  const lines: { key: string; tone: string; body: ReactNode }[] = [];
  if (notStarted) lines.push({ key: "start", tone: late ? "warning" : "info", body: <>
    <strong>{m.f74NotStarted}</strong> <span>{fill(m.f74PlanToday, { from: berlinClock(today.start!, locale), until: berlinClock(today.end!, locale) })}</span>
    <Button disabled={busy} onClick={() => void shift("start")}>{m.shStart}</Button>
    <Button variant="ghost" onClick={() => dismiss(`start:${today.start}`)}>{m.f74Later}</Button></> });
  if (offHours && due) lines.push({ key: "off", tone: "warning", body: <>
    <strong>{m.f74OffHours}</strong> <span>{fill(m.f74ClosesAt, { time: berlinClock(due.at, locale) })}</span>
    <Button variant="secondary" onClick={() => setRequesting(true)}>{m.f74Request}</Button></> });
  if (pending && state !== "off") lines.push({ key: "pending", tone: "info", body: <><strong>{fill(m.f74Pending, { time: berlinClock(pending.until, locale) })}</strong></> });
  if (answered && !dismissed[`answer:${answered.id}:${answered.version}`]) lines.push({ key: "answer", tone: answered.status === "rejected" ? "warning" : "success", body: <>
    <strong>{answerText(answered, m, locale)}</strong>{answered.decision?.comment && <span> „{answered.decision.comment}“</span>}
    <Button variant="ghost" onClick={() => dismiss(`answer:${answered.id}:${answered.version}`)}>{m.close}</Button></> });
  if (closure && !dismissed[`closure:${closure.at}`]) lines.push({ key: "closure", tone: "warning", body: <>
    <strong>{fill(closure.late ? m.f74ClosedLate : m.f74Closed, { time: berlinClock(closure.at, locale) })}</strong>
    {closure.pausedServices > 0 && <span>{m.f74ServicePaused}</span>}
    <Link href="/shifts" className="button button-secondary">{m.f74ProposeCorrection}</Link>
    <Button variant="ghost" onClick={() => dismiss(`closure:${closure.at}`)}>{m.close}</Button></> });
  return <>
    {lines.length > 0 && <div className="shift-control-bar" data-testid="shift-control-bar" role="status">{lines.map(line =>
      <p key={line.key} className="shift-control-line" data-kind={line.key} data-tone={line.tone} data-late={line.key === "start" && late ? "" : undefined}>{line.body}</p>)}
      {error && <p className="field-error" role="alert">{error}</p>}</div>}
    {warning && due && <Dialog open title={m.f74WarningTitle} closeLabel={m.close} onClose={() => dismiss(`warn:${due.at}`)} className="shift-warning">
      <p data-testid="shift-warning-text">{fill(m.f74WarningText, { time: berlinClock(due.at, locale) })}</p>
      <div className="shift-actions">
        <Button onClick={() => { dismiss(`warn:${due.at}`); setRequesting(true); }}>{due.basis === "overtime-end" ? m.f74Extend : m.f74Request}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => { dismiss(`warn:${due.at}`); void shift("end"); }}>{m.f74CloseNow}</Button>
        <Button variant="ghost" onClick={() => dismiss(`warn:${due.at}`)}>{m.f74Later}</Button>
      </div>
    </Dialog>}
    {requesting && <OvertimeRequestDialog control={control} onClose={() => setRequesting(false)} onSaved={() => { setRequesting(false); reload(); }} />}
  </>;
}

export function answerText(item: OvertimeCase, m: Dictionary, locale: string) {
  const time = berlinClock(item.decision?.until ?? item.until, locale), by = item.decision?.by ?? "";
  return fill(item.status === "approved" ? m.f74Approved : item.status === "changed" ? m.f74Changed : m.f74Rejected, { time, name: by });
}

/** §3.3 point 4: until when (after the current end, at the latest 23:59) and why; "other" needs a text. */
function OvertimeRequestDialog({ control, onClose, onSaved }: { control: ShiftControlView; onClose: () => void; onSaved: () => void }) {
  const { messages: m, locale } = useLocalization();
  const request = useShiftRequest(), id = useId();
  const [until, setUntil] = useState(() => { const from = control.due?.at ?? Date.now(); return berlinClock(Math.min(from + 3_600_000, control.latestUntil ?? from + 3_600_000), locale); });
  const [reason, setReason] = useState(control.reasons[0]?.code ?? "other"), [text, setText] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [commandId] = useState(() => crypto.randomUUID());
  async function submit() {
    const [hours, minutes] = until.split(":").map(Number);
    if (!Number.isInteger(hours) || !Number.isInteger(minutes)) { setError(m.f74RequestInvalid); return; }
    // The chosen wall-clock time on the shift's Berlin day: shift the current end by the difference in minutes.
    const base = control.due?.at ?? Date.now(), [baseHours, baseMinutes] = berlinClock(base, "de-DE").split(":").map(Number);
    const at = base + ((hours! * 60 + minutes!) - (baseHours! * 60 + baseMinutes!)) * 60_000;
    if (reason === "other" && !text.trim()) { setError(m.f74ReasonTextRequired); return; }
    setBusy(true); setError(null);
    try { await request({ action: "overtime", until: at, reason, text: text.trim() || null, commandId }); onSaved(); }
    catch (caught) { setError(caught instanceof Error && caught.message === "CONFLICT" ? m.f74RequestPending : m.f74RequestInvalid); }
    finally { setBusy(false); }
  }
  return <Dialog open title={m.f74RequestTitle} closeLabel={m.cancel} onClose={onClose}>
    <form className="overtime-form" noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
      <p className="field-help">{fill(m.f74RequestHelp, { time: control.latestUntil ? berlinClock(control.latestUntil, locale) : "23:59" })}</p>
      <label htmlFor={`${id}-until`}>{m.f74Until}</label>
      <TextInput id={`${id}-until`} type="time" step={300} required value={until} onChange={event => setUntil(event.target.value)} />
      <label htmlFor={`${id}-reason`}>{m.f74Reason}</label>
      <Select id={`${id}-reason`} value={reason} onChange={event => setReason(event.target.value)}>
        {control.reasons.map(item => <option key={item.code} value={item.code}>{reasonLabel(item, m)}</option>)}</Select>
      <label htmlFor={`${id}-text`}>{reason === "other" ? m.f74ReasonTextRequiredLabel : m.f74ReasonText}</label>
      <TextInput id={`${id}-text`} maxLength={500} value={text} required={reason === "other"} onChange={event => setText(event.target.value)} />
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="shift-actions"><Button type="submit" disabled={busy}>{m.f74Send}</Button><Button variant="ghost" onClick={onClose}>{m.cancel}</Button></div>
    </form>
  </Dialog>;
}
