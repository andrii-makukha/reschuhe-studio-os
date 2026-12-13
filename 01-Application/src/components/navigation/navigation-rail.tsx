"use client";

import { CustomerWorkspaceLink as Link } from "@/customer-workspace/customer-workspace-link";
import { useLocalization } from "@/localization/localization-provider";
import { formatNumber } from "@/localization/formatting";
import { useStaffAccess } from "@/staff-access/access-provider";
import { findWorkspaceByPath } from "@/workspaces/workspace-model";
import { usePathname } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { navigationFocusEvent, railLabel, shortcutLetter, visibleNavigation, type NavigationItem } from "./navigation-model";
import "./navigation.css";


type Tip = { item: NavigationItem; top: number; left: number };

/**
 * F58: the navigation rail. Collapsed it shows icon and short label; wide it adds group headings.
 * The hint (name, description, shortcut) follows hover and keyboard focus, never takes the focus and closes on Escape.
 */
export function NavigationRail({ wide, onNavigate, queueCount }: { wide: boolean; onNavigate?: () => void; queueCount?: number | null }) {
  const pathname = usePathname();
  const { messages, locale } = useLocalization();
  const { hasPermission } = useStaffAccess();
  const current = findWorkspaceByPath(pathname);
  const prefix = useId();
  const [tip, setTip] = useState<Tip | null>(null);
  const tipNode = useRef<HTMLDivElement>(null);
  // Each time the hint moves to another item: centre it on the item, then keep it 8 px inside the window.
  useLayoutEffect(() => { if (tip && tipNode.current) placeInWindow(tipNode.current, tip); }, [tip]);
  const show = (element: HTMLElement, item: NavigationItem) => {
    const box = element.getBoundingClientRect();
    setTip({ item, top: box.top + box.height / 2, left: box.right + 8 });
  };
  useEffect(() => {
    if (!tip) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setTip(null); };
    const away = () => setTip(null);
    document.addEventListener("keydown", close, true);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => { document.removeEventListener("keydown", close, true); window.removeEventListener("scroll", away, true); window.removeEventListener("resize", away); };
  }, [tip]);
  const shortcut = (item: NavigationItem) => <><kbd>G</kbd> {messages.navShortcutThen} <kbd>{shortcutLetter(item)}</kbd></>;
  return <nav className="rail-nav" data-wide={wide || undefined} aria-label={messages.navigationLabel}>
    {visibleNavigation(hasPermission).map(({ group, items }) => <div className="rail-group" key={group}>
      <p className={wide ? "rail-group-title" : "sr-only"}>{messages[group]}</p>
      <ul>{items.map(item => {
        const count = item.badge === "queue" && queueCount ? queueCount : 0;
        const hintId = `${prefix}-${item.id}`;
        return <li key={item.id}>
          <Link href={item.href} data-nav-id={item.id} data-nav-key={item.key} className="rail-item" aria-current={(item.workspace ? current?.id === item.workspace : !item.href.includes("#") && pathname === item.href) ? "page" : undefined} aria-describedby={hintId}
            onClick={() => { setTip(null); const anchor = item.anchor; if (anchor) window.dispatchEvent(new CustomEvent(navigationFocusEvent, { detail: anchor })); onNavigate?.(); }}
            onMouseEnter={event => show(event.currentTarget, item)} onMouseLeave={() => setTip(null)}
            onFocus={event => { if (event.currentTarget.matches(":focus-visible")) show(event.currentTarget, item); }} onBlur={() => setTip(null)}>
            <svg className="rail-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={item.icon} /></svg>
            {(() => {
              const label = messages[item.labelKey], visible = wide ? label : railLabel(label, messages.navRailHyphenation);
              // Soft hyphens stay out of the accessible name: the screen reader reads the whole word.
              return visible === label ? <span className="rail-label" lang={locale}>{label}</span> : <><span className="rail-label" lang={locale} aria-hidden="true">{visible}</span><span className="sr-only">{label}</span></>;
            })()}
            {count > 0 && <span className="rail-badge"><span aria-hidden="true">{formatNumber(count, locale)}</span><span className="sr-only">, {formatNumber(count, locale)} {messages.navQueueCount}</span></span>}
          </Link>
          <span id={hintId} hidden>{messages[item.descriptionKey]}. {messages.navShortcut}: G {messages.navShortcutThen} {shortcutLetter(item)}</span>
        </li>;
      })}</ul>
    </div>)}
    {/* The hint lives in <body>, above the page and the rail, so no container clips or covers it; it stays inside the window. */}
    {tip && createPortal(<div className="rail-tip" aria-hidden="true" data-testid="rail-tip" lang={locale} style={{ top: tip.top, left: tip.left }} ref={tipNode}>
      <strong>{messages[tip.item.labelKey]}</strong><span>{messages[tip.item.descriptionKey]}</span><span className="rail-tip-keys">{shortcut(tip.item)}</span>
    </div>, document.body)}
  </nav>;
}

function placeInWindow(node: HTMLDivElement, { top: centre, left }: Tip) {
  const margin = 8, height = node.offsetHeight, width = node.offsetWidth;
  node.style.top = `${Math.max(margin, Math.min(centre - height / 2, window.innerHeight - height - margin))}px`;
  node.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - width - margin))}px`;
}

const typing = (target: EventTarget | null) => target instanceof Element && !!target.closest("input, textarea, select, [contenteditable=''], [contenteditable=true]");

/** G then a letter opens a section, unless the focus is in a field or a modifier is held. Physical keys work on every layout. */
export function useGoShortcuts() {
  useEffect(() => {
    let armed = 0;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) { armed = 0; return; }
      if (document.querySelector("dialog[open]:not(.dialog-rail)")) return;
      const now = Date.now();
      if (armed && now - armed < 1500 && event.code !== "KeyG") {
        armed = 0;
        const link = [...document.querySelectorAll<HTMLAnchorElement>("a[data-nav-id]")].find(element => element.dataset.navKey === event.code);
        if (link) { event.preventDefault(); link.click(); }
        return;
      }
      armed = event.code === "KeyG" && !event.shiftKey ? now : 0;
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

/** The number in the workshop queue: read on each page change and on return to the window, never on a timer. */
export function useQueueCount(pathname: string, demo: boolean) {
  const { session, status, transportSuspended } = useStaffAccess();
  const csrf = session?.csrfToken, permitted = !!session?.permissions.includes("processing:read");
  // DEMO never reads the studio data, so the badge is off while DEMO is on.
  const ready = status === "ready" && permitted && !transportSuspended && !!csrf && !demo;
  const context = session?.contextId;
  const [state, setState] = useState<{ context?: string; count: number | null }>({ count: null });
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const read = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch("/api/processing/queue", { method: "POST", cache: "no-store", credentials: "same-origin", signal: controller.signal,
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf! }, body: JSON.stringify({ query: "", scope: "all", due: "all", state: "all", offset: 0, limit: 1 }) });
        const value = await response.json();
        if (!controller.signal.aborted && response.ok && value.ok === true && typeof value.data?.total === "number") setState({ context, count: value.data.total });
      } catch { /* The badge is optional; the queue page reports its own errors. */ }
    };
    void read();
    window.addEventListener("focus", read);
    return () => { controller.abort(); window.removeEventListener("focus", read); };
  }, [ready, csrf, context, pathname]);
  return ready && state.context === context ? state.count : null;
}
