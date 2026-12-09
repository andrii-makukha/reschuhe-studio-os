"use client";

// F72: the shared states of Studio OS (owner-approved proposal S11_F72_F58_PROPOSAL.md, cards VStates).
// Every component takes its own title and description; the shared labels come from the dictionaries.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocalization } from "@/localization/localization-provider";
import { formatDate } from "@/localization/formatting";
import { cancelMotion, playMotion } from "@/motion/animate";
import { Badge, Button, Dialog, TextInput } from "./controls";

type StateText = { title: string; description: string; action?: ReactNode };
const stamp = { dateStyle: "short", timeStyle: "short" } as const;

function StateFrame({ kind, mark, title, description, action, children, role }: StateText & { kind: string; mark: string; children?: ReactNode; role?: "alert" | "status" }) {
  return <section className={`state-panel state-${kind}`} data-testid={`${kind}-state`} role={role} aria-busy={kind === "loading" || undefined}>
    <span className="state-mark" aria-hidden="true">{mark}</span><h2>{title}</h2><p>{description}</p>{children}{action && <div className="state-action">{action}</div>}
  </section>;
}

/** Nothing here yet. `steps` turns it into the first-run variant; `planned` marks a part that is not built. */
export function EmptyState({ steps, planned, ...text }: StateText & { steps?: readonly { label: string; due?: string }[]; planned?: boolean }) {
  return <StateFrame kind={planned ? "planned" : "empty"} mark="—" {...text}>
    {steps?.length ? <ol className="state-steps">{steps.map(step => <li key={step.label}><span>{step.label}</span>{step.due && <small>{step.due}</small>}</li>)}</ol> : null}
  </StateFrame>;
}

/** Placeholder blocks appear only after 300 ms, so quick answers do not flicker; they never move. */
export function LoadingState(text: StateText) {
  const [shown, setShown] = useState(false);
  // A timer, not a CSS delay: reduced motion switches CSS animations off.
  useEffect(() => { const timer = window.setTimeout(() => setShown(true), 300); return () => window.clearTimeout(timer); }, []);
  return <StateFrame kind="loading" mark="…" {...text}><div className="state-skeleton" aria-hidden="true" data-shown={shown || undefined}><i /><i /><i /></div></StateFrame>;
}

/** Something did not load or save. `keepsInput` tells the employee that the form still holds what they typed. */
export function ErrorState({ keepsInput, ...text }: StateText & { keepsInput?: boolean }) {
  const { messages } = useLocalization();
  return <StateFrame kind="error" mark="!" {...text}>{keepsInput && <p className="state-kept">{messages.stateErrorKept}</p>}</StateFrame>;
}

/** Someone else changed the record. Author and time are shown when the server reports them. */
export function ConflictState({ title, description, changedBy, changedAt, onRefresh, onShowChanges }: Partial<StateText> & { changedBy?: string; changedAt?: string; onRefresh: () => void; onShowChanges?: () => void }) {
  const { messages, locale } = useLocalization();
  return <StateFrame kind="conflict" mark="↻" role="alert" title={title ?? messages.stateConflictTitle} description={description ?? messages.stateConflictKeep}
    action={<>{onShowChanges && <Button variant="ghost" onClick={onShowChanges}>{messages.stateShowChanges}</Button>}<Button variant="secondary" onClick={onRefresh}>{messages.stateRefresh}</Button></>}>
    {changedBy && <p className="state-meta">{messages.stateConflictBy}: {changedBy}{changedAt && <> · <time dateTime={changedAt}>{formatDate(new Date(changedAt), locale, stamp)}</time></>}</p>}
  </StateFrame>;
}

/** The employee lacks the right; there is no access request yet, so the state says who grants it. */
export function NoAccessState(text: StateText) {
  const { messages } = useLocalization();
  return <StateFrame kind="no-access" mark="⊘" {...text}><p className="state-meta">{messages.stateNoAccessHint}</p></StateFrame>;
}

/** Saved locally and waiting for the connection. */
export function QueuedState({ retryAt, ...text }: StateText & { retryAt?: string }) {
  const { messages, locale } = useLocalization();
  return <StateFrame kind="queued" mark="⋯" role="status" {...text}>
    <p className="state-meta"><Badge tone="info">{messages.stateQueued}</Badge>{retryAt && <> {messages.stateQueuedRetryAt}: <time dateTime={retryAt}>{formatDate(new Date(retryAt), locale, stamp)}</time></>}</p>
  </StateFrame>;
}

/** An action that cannot be undone. Cancel has the focus; the reason is required and goes to the log with the action. */
export function ConfirmDangerDialog({ open, title, onCancel, ...body }: { open: boolean; title: string; description: string; onCancel: () => void; onConfirm: (reason: string) => void; confirmLabel?: string }) {
  const { messages } = useLocalization();
  // The body mounts on every opening, so the reason always starts empty.
  return <Dialog open={open} onClose={onCancel} title={title} closeLabel={messages.cancel}>{open && <DangerBody onCancel={onCancel} {...body} />}</Dialog>;
}
function DangerBody({ description, onCancel, onConfirm, confirmLabel }: { description: string; onCancel: () => void; onConfirm: (reason: string) => void; confirmLabel?: string }) {
  const { messages } = useLocalization();
  const [reason, setReason] = useState("");
  const frame = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => { const handle = requestAnimationFrame(() => frame.current?.querySelector<HTMLButtonElement>("[data-danger-cancel]")?.focus()); return () => cancelAnimationFrame(handle); }, []);
  const trimmed = reason.trim();
  return <div className="danger-dialog" data-testid="confirm-danger" ref={frame}><p>{description}</p>
    <div className="form-field"><label htmlFor={id}>{messages.dangerReason}</label><TextInput id={id} required aria-describedby={`${id}-help`} value={reason} onChange={event => setReason(event.target.value)} /><p id={`${id}-help`} className="field-help">{messages.dangerReasonHelp}</p></div>
    <div className="danger-actions"><Button data-danger-cancel variant="secondary" onClick={onCancel}>{messages.cancel}</Button><Button className="button-danger" disabled={!trimmed} onClick={() => onConfirm(trimmed)}>{confirmLabel ?? messages.dangerConfirm}</Button></div>
  </div>;
}

/** A short confirmation at the bottom; it leaves by itself after three seconds and never takes the focus. */
export function Toast({ message, onDone, duration = 3000 }: { message: string | null; onDone: () => void; duration?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; }, [onDone]);
  useEffect(() => {
    if (!message) return;
    const element = ref.current;
    if (element) playMotion(element, "panel");
    const timer = window.setTimeout(() => done.current(), duration);
    return () => { window.clearTimeout(timer); if (element) cancelMotion(element); };
  }, [message, duration]);
  return <div className="toast-region" role="status" aria-live="polite">{message && <div className="toast" ref={ref} data-testid="toast">{message}</div>}</div>;
}
