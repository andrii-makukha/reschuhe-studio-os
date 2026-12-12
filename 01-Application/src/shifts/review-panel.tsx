"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button } from "@/components/ui/controls";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { formatDate } from "@/localization/formatting";
import { useLocalization } from "@/localization/localization-provider";
import type { ReviewItem, ReviewKind, ReviewView } from "./control-contract";
import { useShiftRequest } from "./shift-control-bar";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
const itemKey: Record<ReviewItem, "f74ItemShifts" | "f74ItemOvertime" | "f74ItemCorrections" | "f74ItemArbzg" | "f74ItemTimesheets" | "f74ItemRegister" | "f74ItemWeeks"> = {
  shifts: "f74ItemShifts", overtime: "f74ItemOvertime", corrections: "f74ItemCorrections", arbzg: "f74ItemArbzg", timesheets: "f74ItemTimesheets", register: "f74ItemRegister", weeks: "f74ItemWeeks",
};
const itemLink: Partial<Record<ReviewItem, string>> = { timesheets: "/shifts/timesheet", register: "/reports", corrections: "/shifts" };

/** F74 §3.5: checklist of a week or a month. Marks are immutable; a new record reopens an item; the closure keeps author and time. */
export function ReviewPanel({ kind, start, onClose }: { kind: ReviewKind; start: string; onClose: () => void }) {
  const { messages: m, locale } = useLocalization();
  const request = useShiftRequest();
  const [view, setView] = useState<ReviewView | null>(null), [failed, setFailed] = useState<string | null>(null), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    request<ReviewView>({ action: "review", kind, start }).then(next => { if (active) { setView(next); setFailed(null); } }).catch(error => { if (active) setFailed(error instanceof Error ? error.message : "UNAVAILABLE"); });
    return () => { active = false; };
  }, [request, kind, start, revision]);
  const run = useCallback(async (body: object) => {
    setBusy(true);
    try { setView(await request<ReviewView>({ ...body, kind, start, commandId: crypto.randomUUID() })); setFailed(null); }
    catch (error) { setFailed(error instanceof Error ? error.message : "UNAVAILABLE"); setRevision(n => n + 1); }
    finally { setBusy(false); }
  }, [request, kind, start]);
  const stamp = (at: number) => formatDate(at, locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const day = (date: string) => formatDate(Date.parse(date + "T12:00:00Z"), locale, { day: "2-digit", month: "2-digit", year: "numeric" });
  if (failed === "FORBIDDEN") return <ErrorState title={m.accessDeniedTitle} description={m.f74NotAllowed} />;
  if (!view) return failed ? <ErrorState title={m.errorHeading} description={m.f74ReviewError} action={<Button variant="secondary" onClick={() => setRevision(n => n + 1)}>{m.retry}</Button>} /> : <LoadingState title={m.shLoading} description="" />;
  const title = kind === "week" ? fill(m.f74ReviewWeekTitle, { from: day(view.start), to: day(view.end) }) : fill(m.f74ReviewMonthTitle, { month: formatDate(Date.parse(view.start + "T12:00:00Z"), locale, { month: "long", year: "numeric" }) });
  return <section className="panel review-panel" data-testid="review-panel" aria-labelledby="review-title">
    <div className="section-heading"><h2 id="review-title">{title}</h2>
      <span>{view.closed ? <Badge tone="success">{m.f74ReviewClosed}</Badge> : <Badge tone="warning">{m.f74ReviewOpen}</Badge>} <Button variant="ghost" onClick={onClose}>{m.close}</Button></span></div>
    <ol className="review-items">{view.items.map(item => <li key={item.item} data-testid={`review-item-${item.item}`} data-state={item.state}>
      <span className="review-item-name"><strong>{m[itemKey[item.item]]}</strong> · {fill(m.f74ItemRecords, { n: item.records })}{item.open > 0 && <> · <span className="field-error">{fill(m.f74ItemOpen, { n: item.open })}</span></>}</span>
      <span className="review-item-state">
        {item.state === "reopened" && <Badge tone="warning">{m.f74ItemReopened}</Badge>}
        {(item.state === "checked" || item.state === "viewed") && item.mark && <Badge tone="success">{fill(item.state === "viewed" ? m.f74ItemViewedBy : m.f74ItemCheckedBy, { name: item.mark.by, time: stamp(item.mark.at) })}{item.mark.as === "deputy" ? ` · ${m.f74AsDeputy}` : ""}</Badge>}
        {itemLink[item.item] && <a className="button button-ghost" href={itemLink[item.item]}>{m.f74OpenRecords}</a>}
        {item.state !== "checked" && item.state !== "viewed" && <Button variant="secondary" disabled={busy || (!item.viewedOnly && item.open > 0)} onClick={() => void run({ action: "review-mark", item: item.item, expectedVersion: item.version })}>
          {item.viewedOnly ? m.f74MarkViewed : m.f74MarkChecked}</Button>}
      </span>
    </li>)}</ol>
    {failed === "CONFLICT" && <p className="field-error" role="alert">{m.f74ReviewConflict}</p>}
    {!view.closed && <div className="shift-actions"><Button disabled={busy || !view.closable} onClick={() => void run({ action: "review-close", expectedVersion: view.closureVersion })}>{m.f74CloseReview}</Button>
      {!view.closable && <span className="muted">{m.f74CloseReviewHelp}</span>}</div>}
    {(view.closures.length > 0 || view.marks.length > 0) && <details className="setting-history"><summary>{m.f74ReviewHistory}</summary><ol>
      {view.closures.map(row => <li key={`c${row.version}`}>{stamp(row.at)} · {fill(m.f74HistoryClosed, { name: row.by })}{row.as === "deputy" ? ` (${m.f74AsDeputy})` : ""}</li>)}
      {view.marks.map(row => <li key={`${row.item}${row.version}`}>{stamp(row.at)} · {m[itemKey[row.item]]}: {fill(row.state === "viewed" ? m.f74HistoryViewed : m.f74HistoryChecked, { name: row.by, n: row.records })}{row.as === "deputy" ? ` (${m.f74AsDeputy})` : ""}</li>)}
    </ol></details>}
  </section>;
}
