"use client";

import { useEffect, useId, useRef, type ReactNode, type ButtonHTMLAttributes, type InputHTMLAttributes, type SelectHTMLAttributes } from "react";

import { cancelMotion, playMotion } from "@/motion/animate";

export function Button({ variant = "primary", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" }) {
  return <button type="button" className={`button button-${variant} ${className}`} {...props} />;
}
export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) { return <input {...props} className={`input ${props.className ?? ""}`} />; }
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) { return <select {...props} className={`input ${props.className ?? ""}`} />; }
export function FormField({ label, help, error, children }: { label: string; help?: string; error?: string; children: (id: string, descriptionId?: string) => ReactNode }) {
  const id = useId();
  return <div className="form-field"><label htmlFor={id}>{label}</label>{children(id, help || error ? `${id}-description` : undefined)}{(error || help) && <p id={`${id}-description`} className={error ? "field-error" : "field-help"}>{error || help}</p>}</div>;
}
export function Checkbox({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="checkbox"><input {...props} type="checkbox" />{label}</label>;
}
export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "success" | "warning" | "error" | "info" }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}
export function PageHeader({ eyebrow, title, description, action }: { eyebrow?: string; title: string; description?: string; action?: ReactNode }) {
  return <div className="page-header"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h1 id="page-heading" tabIndex={-1}>{title}</h1>{description && <p className="page-description">{description}</p>}</div>{action && <div className="page-action">{action}</div>}</div>;
}
export function StatePanel({ title, description, action, kind = "empty" }: { title: string; description: string; action?: ReactNode; kind?: "empty" | "planned" | "error" | "loading" }) {
  return <section className={`state-panel state-${kind}`} data-testid={`${kind}-state`} aria-busy={kind === "loading" || undefined}><span className="state-mark" aria-hidden="true">{kind === "error" ? "!" : kind === "loading" ? "…" : "—"}</span><h2>{title}</h2><p>{description}</p>{action && <div className="state-action">{action}</div>}</section>;
}
export function Dialog({ open, onClose, title, closeLabel, children }: { open: boolean; onClose: () => void; title: string; closeLabel: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const lastInteraction = useRef<HTMLElement | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const titleId = useId();
  useEffect(() => {
    // Pointer activation does not focus buttons in WebKit. Remember the actual trigger
    // before React opens the modal, rather than relying only on activeElement.
    const rememberTrigger = (event: Event) => {
      if (ref.current?.open || !(event.target instanceof Element)) return;
      const target = event.target.closest("button, a[href], input, select, textarea, [tabindex]");
      lastInteraction.current = target instanceof HTMLElement ? target : null;
    };
    document.addEventListener("pointerdown", rememberTrigger, true);
    document.addEventListener("keydown", rememberTrigger, true);
    return () => {
      document.removeEventListener("pointerdown", rememberTrigger, true);
      document.removeEventListener("keydown", rememberTrigger, true);
    };
  }, []);
  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) {
      const active = document.activeElement;
      returnFocus.current = lastInteraction.current ?? (active instanceof HTMLElement ? active : null);
      lastInteraction.current = null;
      dialog.showModal();
      playMotion(dialog, "panel");
    } else if (!open && dialog?.open) { cancelMotion(dialog); dialog.close(); }
    return () => { if (dialog) cancelMotion(dialog); };
  }, [open]);
  function restoreFocus() {
    if (ref.current?.open) return;
    const target = returnFocus.current;
    returnFocus.current = null;
    if (target?.isConnected && !target.matches(":disabled") && !target.closest("dialog:not([open])") && target.getClientRects().length) target.focus({ preventScroll: true });
  }
  return <dialog className="dialog" ref={ref} aria-labelledby={titleId} onClose={restoreFocus} onCancel={(event) => { event.preventDefault(); onClose(); }}><div className="dialog-heading"><h2 id={titleId}>{title}</h2><Button variant="ghost" onClick={onClose}>{closeLabel}</Button></div>{children}</dialog>;
}
export type Column<T> = { id: string; heading: string; numeric?: boolean; render: (row: T) => ReactNode };
export function DataTable<T extends { id: string }>({ caption, columns, rows, selectedId }: { caption: string; columns: readonly Column<T>[]; rows: readonly T[]; selectedId?: string }) {
  return <div className="table-scroll" role="region" aria-label={caption} tabIndex={0}><table><caption className="sr-only">{caption}</caption><thead><tr>{columns.map(column => <th key={column.id} scope="col" className={column.numeric ? "numeric" : undefined}>{column.heading}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.id} data-selected={row.id === selectedId || undefined}>{columns.map(column => <td key={column.id} className={column.numeric ? "numeric" : undefined}>{column.render(row)}</td>)}</tr>)}</tbody></table></div>;
}
