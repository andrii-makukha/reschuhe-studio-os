'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/controls';
import { ConfirmDangerDialog, Toast } from '@/components/ui/states';
import { formatDate } from '@/localization/formatting';
import type { Locale } from '@/localization/messages';
import { useStaffAccess } from '@/staff-access/access-provider';
import type { DaySignInPause } from './contract';
import type { DayText } from './text';

const stamp = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } as const;

/**
 * F78: pauses of password sign-in for the leadership. A pause still running can be ended early by Management
 * (owner 11.12.2026): with a confirmation and a reason, written to the security log. The thresholds do not change.
 */
export function SignInPauses({ pauses, locale, text: m, onChanged }: { pauses: readonly DaySignInPause[]; locale: Locale; text: DayText; onChanged: () => void }) {
  const { session, hasPermission } = useStaffAccess();
  const [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [done, setDone] = useState<string | null>(null), [failed, setFailed] = useState(false);
  const canClear = hasPermission('settings:studio');
  async function clear(reason: string) {
    if (!session || busy) return;
    setBusy(true); setFailed(false);
    try {
      const response = await fetch('/api/staff-access/clear-sign-in-pause', { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken }, body: JSON.stringify({ reason }) });
      const body = await response.json() as { ok: boolean; data?: { cleared: boolean } };
      if (!body.ok) throw new Error('failed');
      setConfirm(false); setDone(body.data?.cleared ? m.pauseCleared : m.pauseAlreadyOver); onChanged();
    } catch { setFailed(true); } finally { setBusy(false); }
  }
  return <div className="day-pauses" data-testid="sign-in-pauses" role="group" aria-labelledby="day-pauses-title">
    <h3 id="day-pauses-title">{m.pauses}</h3><p>{m.pauseHelp}</p>
    <ul>{pauses.map(pause => <li key={pause.at} data-active={pause.active || undefined}>
      <time dateTime={new Date(pause.at).toISOString()}>{formatDate(pause.at, locale, stamp)}</time>
      {' · '}{m.pauseLine.replace('{attempts}', String(pause.attempts))}
      {pause.profiles.length > 0 && <> · {m.pauseProfiles}: {pause.profiles.join(', ')}</>}
      {pause.unknown > 0 && <> · {m.pauseUnknown.replace('{n}', String(pause.unknown))}</>}
      {pause.active && <strong className="day-pause-state"> · {m.pauseRunning.replace('{time}', formatDate(pause.until, locale, { hour: '2-digit', minute: '2-digit' }))}</strong>}
      {pause.cleared && <span className="day-pause-state"> · {m.pauseClearedBy.replace('{name}', pause.cleared.by).replace('{time}', formatDate(pause.cleared.at, locale, { hour: '2-digit', minute: '2-digit' }))}: „{pause.cleared.reason}“</span>}
      {pause.active && canClear && <div className="day-pause-actions"><Button variant="secondary" data-testid="clear-sign-in-pause" disabled={busy} onClick={() => setConfirm(true)}>{m.pauseClear}</Button></div>}
    </li>)}</ul>
    {failed && <p className="field-error" role="alert">{m.pauseClearFailed}</p>}
    <ConfirmDangerDialog open={confirm} title={m.pauseClearTitle} description={m.pauseClearText} confirmLabel={m.pauseClear} onCancel={() => setConfirm(false)} onConfirm={reason => void clear(reason)} />
    {done && <Toast message={done} onDone={() => setDone(null)} />}
  </div>;
}
