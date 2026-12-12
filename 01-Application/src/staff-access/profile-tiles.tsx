"use client";

import { useId, useState, type FormEvent } from "react";
import { Button, Checkbox } from "@/components/ui/controls";
import { useLocalization } from "@/localization/localization-provider";
import type { ProfileTile } from "./access-contract";
import { PasswordInput } from "./password-input";
import "./profile-tiles.css";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""));
const initial = (name: string) => Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "·";

/**
 * F78 (mockup VLogin, owner decision 08.12.2026): who is working now. A tile shows only the name and "on shift";
 * the employee picks their tile and enters the password. Admin and Management with a remembered sign-in on this Mac
 * also get Touch ID on their tile.
 */
export function ProfileTiles({ profiles, idleMinutes, pending, error, keychain, onSignIn, onTouchId, onUseLogin }: {
  profiles: readonly ProfileTile[]; idleMinutes: number; pending: boolean; error: string | null; keychain: boolean;
  onSignIn: (tileId: string, password: string, remember: boolean) => Promise<boolean>; onTouchId: (employeeId: string, name: string) => void; onUseLogin: () => void;
}) {
  const { messages } = useLocalization();
  const id = useId();
  const [selected, setSelected] = useState<string | null>(null), [password, setPassword] = useState(""), [remember, setRemember] = useState(false);
  const chosen = profiles.find(profile => profile.tileId === selected) ?? null;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!chosen) return;
    const supplied = password; setPassword("");
    if (await onSignIn(chosen.tileId, supplied, remember)) { setSelected(null); setRemember(false); }
  }
  function choose(tileId: string) {
    setSelected(tileId); setPassword("");
    // The password field belongs to the chosen tile; focus moves there as soon as it exists.
    requestAnimationFrame(() => document.getElementById(`${id}-password`)?.querySelector("input")?.focus());
  }
  return <div className="profile-tiles" data-testid="profile-tiles">
    <fieldset className="tile-grid" disabled={pending}>
      <legend className="sr-only">{messages.tilesProfiles}</legend>
      {profiles.map(profile => <label key={profile.tileId} className="profile-tile" data-selected={profile.tileId === selected || undefined} data-testid="profile-tile">
        <input type="radio" name={`${id}-tile`} value={profile.tileId} checked={profile.tileId === selected} onChange={() => choose(profile.tileId)} />
        <span className="tile-initial" aria-hidden="true">{initial(profile.name)}</span>
        <span className="tile-name">{profile.name}</span>
        {profile.onShift && <span className="badge badge-success tile-shift">{messages.tilesOnShift}</span>}
        {profile.ending && <span className="badge badge-warning tile-shift" data-testid="tile-shift-ending">{messages.tilesShiftEnding}</span>}
      </label>)}
    </fieldset>
    {chosen && <form className="panel tile-password" onSubmit={submit} id={`${id}-password`} data-testid="tile-password">
      <PasswordInput label={fill(messages.tilesPassword, { name: chosen.name })} value={password} onChange={setPassword} disabled={pending} />
      {keychain && !chosen.remembered && <div className="access-remember"><Checkbox label={messages.accessRememberMac} name="rememberMac" checked={remember} onChange={event => setRemember(event.target.checked)} disabled={pending} /></div>}
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="tile-actions">
        <Button type="submit" disabled={pending || !password} aria-busy={pending}>{pending ? messages.accessSigningIn : fill(messages.tilesSignInAs, { name: chosen.name })}</Button>
        {chosen.remembered && <Button variant="secondary" disabled={pending} onClick={() => onTouchId(chosen.remembered!, chosen.name)}>{messages.tilesTouchId}</Button>}
      </div>
    </form>}
    {!chosen && error && <p className="field-error" role="alert">{error}</p>}
    <p className="field-help tile-footer">{fill(messages.tilesFooter, { n: idleMinutes })}</p>
    <button type="button" className="tile-login-link" onClick={onUseLogin} disabled={pending}>{messages.tilesUseLogin}</button>
  </div>;
}
