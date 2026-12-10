"use client";

import { useId, useState } from "react";
import { Toast } from "@/components/ui/states";
import { useLocalization } from "@/localization/localization-provider";
import { useDocumentRequest } from "@/reception-documents/use-documents";
import { useStaffAccess } from "@/staff-access/access-provider";
import { menuPreferences, themePreferences, type MenuPreference, type ThemePreference } from "./settings-registry";

/**
 * F73: "My view" — theme, language and menu of the signed-in employee. A choice is saved at once (mockup VSettings-6).
 * Theme and menu live in employee_preferences; the language stays in employee_accounts.locale (owner decision 10.12.2026).
 */
export function MyView() {
  const { messages } = useLocalization();
  const { session, changeLocale, localePending, refresh } = useStaffAccess();
  const request = useDocumentRequest("settings");
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState<string | null>(null), [failed, setFailed] = useState(false);
  // The choice shows at once; it is replaced by the stored value when the session comes back.
  const [pending, setPending] = useState<{ theme: ThemePreference; menu: MenuPreference; from: number } | null>(null);
  const [pendingLocale, setPendingLocale] = useState<"de" | "ru" | null>(null);
  if (!session) return null;
  const stored = session.preferences;
  const preferences = pending && pending.from === stored.version ? { ...stored, theme: pending.theme, menu: pending.menu } : stored;
  async function save(next: { theme: ThemePreference; menu: MenuPreference }) {
    if (busy) return;
    setBusy(true); setFailed(false); setPending({ ...next, from: stored.version });
    try {
      await request({ action: "preferences", ...next, expectedVersion: stored.version, commandId: crypto.randomUUID() });
      await refresh();
      setNotice(messages.settingSaved);
    } catch { setFailed(true); await refresh().catch(() => undefined); }
    finally { setBusy(false); setPending(null); }
  }
  const themeLabels: Record<ThemePreference, string> = { light: messages.themeLight, dark: messages.themeDark, system: messages.themeSystem };
  const menuLabels: Record<MenuPreference, string> = { collapsed: messages.menuCollapsed, wide: messages.menuWide };
  return <section className="panel my-view" aria-labelledby="my-view-title" data-testid="my-view">
    <h2 id="my-view-title">{messages.myViewTitle}</h2>
    <div className="my-view-groups">
      <Choice legend={messages.myViewTheme} name="theme" value={preferences.theme} options={themePreferences.map(value => ({ value, label: themeLabels[value] }))} disabled={busy}
        onChange={theme => void save({ theme, menu: preferences.menu })} />
      <Choice legend={messages.myViewLanguage} name="locale" value={localePending && pendingLocale ? pendingLocale : session.employee.locale} options={[{ value: "de" as const, label: "Deutsch", lang: "de" }, { value: "ru" as const, label: "Русский", lang: "ru" }]}
        disabled={localePending} onChange={locale => { setPendingLocale(locale); void changeLocale(locale); }} />
      <Choice legend={messages.myViewMenu} name="menu" value={preferences.menu} options={menuPreferences.map(value => ({ value, label: menuLabels[value] }))} disabled={busy}
        onChange={menu => void save({ theme: preferences.theme, menu })} />
    </div>
    <p className="field-help">{messages.myViewNote}</p>
    {failed && <p className="field-error" role="alert">{messages.settingSaveFailed}</p>}
    <Toast message={notice} onDone={() => setNotice(null)} />
  </section>;
}

function Choice<T extends string>({ legend, name, value, options, disabled, onChange }: { legend: string; name: string; value: T; options: readonly { value: T; label: string; lang?: string }[]; disabled: boolean; onChange: (value: T) => void }) {
  const id = useId();
  return <fieldset className="choice-field" disabled={disabled} data-testid={`my-view-${name}`}>
    <legend>{legend}</legend>
    <div className="choice-group">{options.map(option => <label key={option.value} lang={option.lang}><input type="radio" name={`${id}-${name}`} value={option.value} checked={option.value === value}
      onChange={() => onChange(option.value)} /><span>{option.label}</span></label>)}</div>
  </fieldset>;
}
