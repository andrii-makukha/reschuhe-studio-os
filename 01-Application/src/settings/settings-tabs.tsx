"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import "./settings.css";

export interface SettingsTab { id: string; label: string; content: ReactNode }

/**
 * F73: the tabs of "Settings" (mockup VSettings). The open tab is part of the address (?tab=…), so it can be linked
 * and survives a reload. Arrow keys, Home and End move between tabs (WAI-ARIA tabs with automatic activation).
 */
export function SettingsTabs({ label, tabs }: { label: string; tabs: readonly SettingsTab[] }) {
  const router = useRouter(), pathname = usePathname(), search = useSearchParams(), prefix = useId();
  const requested = search.get("tab");
  const active = tabs.find(tab => tab.id === requested) ?? tabs[0];
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  if (!active) return null;
  const open = (id: string, focus = false) => {
    const params = new URLSearchParams(search.toString()); params.set("tab", id);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    if (focus) buttons.current[tabs.findIndex(tab => tab.id === id)]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
      : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    open(tabs[next]!.id, true);
  };
  return <div className="settings-tabs">
    <div className="settings-tablist" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => <button key={tab.id} ref={node => { buttons.current[index] = node; }} type="button" role="tab" id={`${prefix}-${tab.id}`}
        aria-selected={tab.id === active.id} aria-controls={`${prefix}-${tab.id}-panel`} tabIndex={tab.id === active.id ? 0 : -1} data-tab={tab.id}
        onClick={() => open(tab.id)} onKeyDown={event => onKeyDown(event, index)}>{tab.label}</button>)}
    </div>
    <div className="settings-panel" role="tabpanel" id={`${prefix}-${active.id}-panel`} aria-labelledby={`${prefix}-${active.id}`} tabIndex={0} data-testid={`settings-tab-${active.id}`}>
      {active.content}
    </div>
  </div>;
}
