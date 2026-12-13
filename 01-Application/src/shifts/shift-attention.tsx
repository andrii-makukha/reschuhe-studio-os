"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { CustomerWorkspaceLink as Link } from "@/customer-workspace/customer-workspace-link";
import { Badge, Button, Dialog, TextInput } from "@/components/ui/controls";
import { Toast } from "@/components/ui/states";
import { formatDate } from "@/localization/formatting";
import { useLocalization } from "@/localization/localization-provider";
import { berlinDate } from "./berlin-calendar";
import { useStaffAccess } from "@/staff-access/access-provider";
import { reasonLabel } from "@/settings/structured-settings";
import type { OvertimeCase, ShiftAttention as Attention } from "./control-contract";
import { sheetDuration } from "./timesheet-contract";
import { berlinClock, useShiftRequest } from "./shift-control-bar";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
const originKey = { request: "f74OriginRequest", extension: "f74OriginExtension", "early-start": "f74OriginEarly", "off-hours": "f74OriginOffHours" } as const;
const closureKey = { auto: "f74RowAuto", late: "f74RowLate", "off-hours-limit": "f74RowLimit", paused: "f74RowPaused" } as const;
const arbzgKey = { "break-6": "f74ArbzgBreak6", "break-9": "f74ArbzgBreak9", daily: "f74ArbzgDaily" } as const;

/** F74 §4.2: rows for the leadership (and a deputy with rights). Each row leads to an action. */
export function ShiftAttention({ compact = false }: { compact?: boolean }) {
  const { messages: m, locale } = useLocalization();
  const { session, transportSuspended } = useStaffAccess();
  const request = useShiftRequest();
  const [data, setData] = useState<Attention | null>(null), [revision, setRevision] = useState(0), [deciding, setDeciding] = useState<{ item: OvertimeCase; decision: "approved" | "rejected" | "changed" } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const reload = useCallback(() => setRevision(n => n + 1), []);
  useEffect(() => {
    if (!session || transportSuspended) return;
    let active = true;
    const read = () => request<Attention>({ action: "attention" }).then(next => { if (active) setData(next); }).catch(() => { /* Next pass retries. */ });
    read();
    const poll = window.setInterval(read, 30_000);
    return () => { active = false; clearInterval(poll); };
  }, [session, transportSuspended, request, revision]);
  // A timesheet blocked by unanswered overtime links here (#overtime-<id>): bring that row into view once it has loaded.
  const loaded = !!data;
  useEffect(() => {
    if (!loaded || !location.hash.startsWith("#overtime-")) return;
    const row = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    row?.scrollIntoView({ block: "center" }); row?.focus();
  }, [loaded]);
  if (!data?.role) return null;
  const empty = !data.cases.length && !data.closures.length && !data.arbzg.length && !data.reviews.length && data.holidaysToConfirm === null && !data.deputyDecisions.length;
  if (empty && compact) return null;
  const day = (date: string) => formatDate(Date.parse(date + "T12:00:00Z"), locale, { weekday: "short", day: "2-digit", month: "2-digit" });
  async function confirmHolidays(year: number) {
    try {
      const views = await (await fetch("/api/settings", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-CSRF-Token": session!.csrfToken }, body: JSON.stringify({ action: "view" }) })).json() as { data: { key: string; value: { off: string[]; confirmed: number[] }; version: number }[] };
      const holidays = views.data.find(view => view.key === "workday.holidays")!;
      const response = await fetch("/api/settings", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-CSRF-Token": session!.csrfToken },
        body: JSON.stringify({ action: "change", key: "workday.holidays", value: { ...holidays.value, confirmed: [...holidays.value.confirmed, year].sort() }, expectedVersion: holidays.version, commandId: crypto.randomUUID() }) });
      if (!(await response.json()).ok) throw new Error("failed");
      setToast(fill(m.f74HolidaysConfirmed, { year })); reload();
    } catch { setToast(m.settingSaveFailed); }
  }
  return <section className="shift-attention" data-testid="shift-attention" aria-labelledby="shift-attention-title">
    <h3 id="shift-attention-title">{m.f74AttentionTitle}{data.role === "deputy" && <> <Badge tone="info">{m.f74AsDeputy}</Badge></>}</h3>
    {empty && <p className="muted">{m.f74AttentionEmpty}</p>}
    <ul className="shift-attention-list">
      {data.cases.map(item => <li key={item.id} id={"overtime-" + item.id} tabIndex={-1} data-testid="overtime-case" data-origin={item.origin}>
        <span><strong>{item.employeeName}</strong> · {m[originKey[item.origin]]} · {day(berlinDate(item.from))} {berlinClock(item.from, locale)}–{berlinClock(item.until, locale)}
          {item.reasonCode && <> · {reasonLabel({ code: item.reasonCode, label: item.reasonLabel }, m)}</>}
          {item.reasonText && <> · „{item.reasonText}“</>}
          <small className="muted"> · {fill(m.f74Waiting, { time: formatDate(item.createdAt, locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) })}</small></span>
        <span className="shift-attention-actions">
          <Button onClick={() => setDeciding({ item, decision: "approved" })}>{m.f74Approve}</Button>
          {(item.origin === "request" || item.origin === "extension") && <Button variant="secondary" onClick={() => setDeciding({ item, decision: "changed" })}>{m.f74Change}</Button>}
          <Button variant="ghost" onClick={() => setDeciding({ item, decision: "rejected" })}>{m.f74Reject}</Button>
        </span>
      </li>)}
      {data.closures.map(row => <li key={`${row.employeeId}:${row.day}:${row.kind}`} data-testid="closure-row" data-kind={row.kind}>
        <span><strong>{row.name}</strong> · {fill(m[closureKey[row.kind]], { time: berlinClock(row.at, locale), n: row.count })} · {day(row.day)}{row.count > 1 && row.kind !== "paused" && <> · ×{row.count}</>}</span>
        <Link href="/shifts" className="button button-ghost">{m.f74OpenShifts}</Link>
      </li>)}
      {data.arbzg.map(row => <li key={`${row.employeeId}:${row.kind}`} data-testid="arbzg-row">
        <span><strong>{row.name}</strong> · {m[arbzgKey[row.kind]]} · {m.shWork} {sheetDuration(row.workMs, false)} · {m.shPauseTime} {sheetDuration(row.breakMs, false)}</span>
      </li>)}
      {data.reviews.map(row => <li key={`${row.kind}:${row.start}`} data-testid="review-row">
        <span><strong>{row.kind === "week" ? m.f74CheckWeek : m.f74CheckMonth}</strong> · {row.kind === "week" ? fill(m.f74WeekOf, { date: day(row.start) }) : formatDate(Date.parse(row.start + "T12:00:00Z"), locale, { month: "long", year: "numeric" })} · {fill(m.f74OpenItems, { n: row.open })}</span>
        <Link href={`/shifts?review=${row.kind}:${row.start}`} className="button button-secondary">{m.f74OpenReview}</Link>
      </li>)}
      {data.holidaysToConfirm !== null && <li data-testid="holiday-row"><span><strong>{fill(m.f74CheckHolidays, { year: data.holidaysToConfirm })}</strong></span>
        <span className="shift-attention-actions"><Link href="/settings?tab=rules" className="button button-ghost">{m.f74OpenRules}</Link>
          <Button variant="secondary" onClick={() => void confirmHolidays(data.holidaysToConfirm!)}>{m.f74ConfirmHolidays}</Button></span></li>}
      {data.deputyDecisions.map(row => <li key={row.from} data-testid="deputy-summary"><span><strong>{fill(m.f74DeputySummary, { n: row.count, from: day(row.from), to: day(row.to) })}</strong> · {row.label}</span>
        <Link href="/shifts" className="button button-ghost">{m.f74OpenShifts}</Link></li>)}
    </ul>
    {deciding && <DecisionDialog key={deciding.item.id + deciding.decision} {...deciding} onClose={() => setDeciding(null)} onDone={text => { setDeciding(null); setToast(text); reload(); }} />}
    <Toast message={toast} onDone={() => setToast(null)} />
  </section>;
}

function DecisionDialog({ item, decision, onClose, onDone }: { item: OvertimeCase; decision: "approved" | "rejected" | "changed"; onClose: () => void; onDone: (text: string) => void }) {
  const { messages: m, locale } = useLocalization();
  const { session } = useStaffAccess();
  const request = useShiftRequest(), id = useId();
  const self = item.employeeId === session?.employee.id;
  const [comment, setComment] = useState(""), [until, setUntil] = useState(berlinClock(item.until, locale)), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [commandId] = useState(() => crypto.randomUUID());
  const needsComment = decision === "rejected" || self;
  async function submit() {
    if (needsComment && !comment.trim()) { setError(m.f74CommentRequired); return; }
    let at: number | null = null;
    if (decision === "changed") {
      const [hours, minutes] = until.split(":").map(Number), [baseHours, baseMinutes] = berlinClock(item.until, "de-DE").split(":").map(Number);
      at = item.until + ((hours! * 60 + minutes!) - (baseHours! * 60 + baseMinutes!)) * 60_000;
    }
    setBusy(true); setError(null);
    try {
      await request({ action: "decide", caseId: item.id, decision, until: at, comment: comment.trim() || null, expectedVersion: item.version, commandId });
      onDone(decision === "approved" ? m.f74DecidedApproved : decision === "changed" ? m.f74DecidedChanged : m.f74DecidedRejected);
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "";
      setError(code === "CONFLICT" ? m.f74AlreadyDecided : code === "FORBIDDEN" ? m.f74NotAllowed : m.f74DecisionInvalid);
    } finally { setBusy(false); }
  }
  const title = decision === "approved" ? m.f74Approve : decision === "changed" ? m.f74Change : m.f74Reject;
  return <Dialog open title={`${title}: ${item.employeeName}`} closeLabel={m.cancel} onClose={onClose}>
    <form className="overtime-form" noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
      <p>{m[originKey[item.origin]]} · {berlinClock(item.from, locale)}–{berlinClock(item.until, locale)}</p>
      {decision === "changed" && <><label htmlFor={`${id}-until`}>{m.f74NewUntil}</label><TextInput id={`${id}-until`} type="time" step={300} value={until} onChange={event => setUntil(event.target.value)} /></>}
      <label htmlFor={`${id}-comment`}>{needsComment ? (self ? m.f74SelfComment : m.f74CommentRequiredLabel) : m.f74Comment}</label>
      <TextInput id={`${id}-comment`} maxLength={500} value={comment} required={needsComment} onChange={event => setComment(event.target.value)} />
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="shift-actions"><Button type="submit" disabled={busy}>{title}</Button><Button variant="ghost" onClick={onClose}>{m.cancel}</Button></div>
    </form>
  </Dialog>;
}
