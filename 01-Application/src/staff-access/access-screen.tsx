"use client";

import { AtelierScene } from "@/atelier/glass-cast";
import { BrandIdentity } from "@/components/brand-identity";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { useLocalization } from "@/localization/localization-provider";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button, Checkbox, Dialog, FormField, PageHeader, TextInput } from "@/components/ui/controls";
import { useStaffAccess, accessErrorCode } from "./access-provider";
import { accessErrorMessage } from "./access-errors";
import { PasswordInput } from "./password-input";
import { macKeychainAvailable, rememberedEntries, type RememberedEntry } from "./mac-keychain";
import type { AccessErrorCode, SignInScreenView } from "./access-contract";
import { ProfileTiles } from "./profile-tiles";

export function PasswordChangeForm({ allowLogout = false }: { allowLogout?: boolean }) {
  const { messages } = useLocalization();
  const { mutate, logout } = useStaffAccess();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AccessErrorCode | "INVALID_REQUEST" | "PASSWORD_MISMATCH" | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(null);
    if (newPassword !== confirmation) { setError("PASSWORD_MISMATCH"); return; }
    const body = { currentPassword, newPassword, commandId: crypto.randomUUID() };
    setCurrentPassword(""); setNewPassword(""); setConfirmation(""); setPending(true);
    try { await mutate<null>("change-password", body); }
    catch (caught) { setError(accessErrorCode(caught)); }
    finally { setPending(false); }
  }
  return <form onSubmit={submit} className="access-form"><PasswordInput label={messages.accessCurrentPassword} value={currentPassword} onChange={setCurrentPassword} disabled={pending} autoFocus={allowLogout} /><PasswordInput label={messages.accessNewPassword} value={newPassword} onChange={setNewPassword} autoComplete="new-password" help={messages.accessPasswordHelp} disabled={pending} name="newPassword" /><PasswordInput label={messages.accessConfirmPassword} value={confirmation} onChange={setConfirmation} autoComplete="new-password" disabled={pending} name="confirmation" />{error && <p className="field-error" role="alert">{error === "PASSWORD_MISMATCH" ? messages.accessPasswordMismatch : accessErrorMessage(error, messages)}</p>}<Button type="submit" disabled={pending} aria-busy={pending}>{pending ? messages.accessSaving : messages.accessChangePassword}</Button>{allowLogout && <Button variant="ghost" disabled={pending} onClick={() => void logout()}>{messages.accessSignOut}</Button>}</form>;
}
const noSubscription = () => () => {};
export function AccessScreen() {
  const { messages } = useLocalization();
  const access = useStaffAccess();
  const [recoveryOpen,setRecoveryOpen]=useState(false);
  const [revealStatus,setRevealStatus]=useState<"idle"|"busy"|"manual">("idle");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AccessErrorCode | "INVALID_REQUEST" | null>(null);
  // Remembered sign-in exists only inside the Mac app (keychain bridge); a browser never shows it.
  const keychain = useSyncExternalStore(noSubscription, macKeychainAvailable, () => false);
  const [remember, setRemember] = useState(false);
  const [entries, setEntries] = useState<RememberedEntry[]>([]);
  const [rememberedEnded, setRememberedEnded] = useState(false);
  const signInVisible = access.status === "ready" && !access.setupRequired && !access.session;
  // F78: profile tiles first; the login form stays one small link away.
  const [screen, setScreen] = useState<SignInScreenView | null>(null);
  const [useForm, setUseForm] = useState(false);
  const rememberedIds = entries.map(entry => entry.employeeId).join(",");
  useEffect(() => {
    if (!signInVisible) return;
    let active = true;
    fetch(`/api/staff-access/profiles${rememberedIds ? `?remembered=${encodeURIComponent(rememberedIds)}` : ""}`, { credentials: "same-origin", cache: "no-store", redirect: "error" })
      .then(response => response.json()).then(body => { if (active && body?.ok && (body.data.mode === "tiles" || body.data.mode === "login") && Array.isArray(body.data.profiles)) setScreen(body.data); })
      .catch(() => { if (active) setScreen(null); });
    return () => { active = false; };
  }, [signInVisible, rememberedIds]);
  const tiles = !useForm && screen?.mode === "tiles" && screen.profiles.length > 0 ? screen : null;
  useEffect(() => {
    if (!signInVisible || !keychain) return;
    let active = true;
    void rememberedEntries().then(found => { if (active) setEntries(found); });
    return () => { active = false; };
  }, [signInVisible, keychain]);
  async function resume(entry: RememberedEntry) {
    setPending(true); setError(null); setRememberedEnded(false);
    try { if (!await access.resumeRemembered(entry, messages.accessResumeReason)) setEntries(await rememberedEntries()); }
    catch (caught) {
      const code = accessErrorCode(caught);
      if (code === "INVALID_CREDENTIALS") { setRememberedEnded(true); setEntries(current => current.filter(item => item.employeeId !== entry.employeeId)); }
      else setError(code);
    } finally { setPending(false); }
  }
  const forced = access.session?.employee.mustChangePassword === true;
  const title = access.status === "loading" ? messages.accessChecking : access.status === "unavailable" ? messages.accessUnavailableTitle : access.setupRequired ? messages.accessSetupTitle : forced ? messages.accessPasswordRequired : signInVisible && tiles ? messages.tilesTitle : messages.accessLoginTitle;
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setError(null);
    const suppliedPassword = password; setPassword("");
    try { await access.login({ login }, suppliedPassword, keychain && remember ? { reason: messages.accessRememberReason } : undefined); setLogin(""); setRemember(false); }
    catch (caught) { setError(accessErrorCode(caught)); }
    finally { setPending(false); }
  }
  async function tileSignIn(tileId: string, suppliedPassword: string, rememberMac: boolean) {
    setPending(true); setError(null);
    try { await access.login({ tileId }, suppliedPassword, keychain && rememberMac ? { reason: messages.accessRememberReason } : undefined); return true; }
    catch (caught) { setError(accessErrorCode(caught)); return false; }
    finally { setPending(false); }
  }
  const notice = access.notice === "expired" ? messages.accessSessionExpired : access.notice === "signedOut" ? messages.accessSignedOut : access.notice === "locked" ? messages.accessLocked : access.notice === "passwordChanged" ? messages.accessPasswordChanged : null;
  return <div className="access-page" data-testid="access-screen"><header className="access-topbar"><Link href="/login" className="brand-lockup access-brand" aria-label={messages.applicationName}><BrandIdentity name={messages.wordmark} productName={messages.productName} /></Link><LanguageSwitcher /></header><main id="main-content" className="access-main"><section className="panel access-card"><p className="eyebrow">{messages.accessStaffOnly}</p><h1 id="page-heading" tabIndex={-1}>{title}</h1>
    {notice && <p className="inline-notice access-notice" role="status">{notice}</p>}
    {access.status === "loading" ? <p className="muted" role="status">{messages.accessCheckingDescription}</p> : access.status === "unavailable" ? <><p className="field-error" role="alert">{access.transportSuspended ? messages.accessTransportUnavailable : accessErrorMessage(access.error, messages)}</p><Button variant="secondary" data-testid="access-retry" onClick={() => void access.refresh()}>{messages.retry}</Button>{access.session && <Button variant="ghost" data-testid="access-offline-signout" onClick={() => void access.logout()}>{messages.accessSignOut}</Button>}</> : access.setupRequired ? <><p className="muted">{messages.accessSetupDescription}</p><div className="inline-notice"><p>{messages.accessSetupLocalOnly}</p><p>{messages.accessSetupSteps}</p></div><p className="field-help">{messages.accessSetupPrivacy}</p><Button variant="secondary" onClick={() => void access.refresh()}>{messages.accessCheckSetup}</Button></> : forced ? <><p className="muted">{messages.accessFirstPasswordDescription}</p><PasswordChangeForm allowLogout /></> : access.session ? <><p className="muted">{messages.accessAlreadySignedIn}</p><Link href="/operations" className="button button-primary">{messages.returnHome}</Link><Button variant="ghost" onClick={() => void access.logout()}>{messages.accessSignOut}</Button></> : tiles ? <><ProfileTiles profiles={tiles.profiles} idleMinutes={tiles.idleMinutes} pending={pending} keychain={keychain} error={error || access.error ? accessErrorMessage(error ?? access.error, messages) : null}
        onSignIn={tileSignIn} onTouchId={employeeId => { const entry = entries.find(item => item.employeeId === employeeId); if (entry) void resume(entry); }} onUseLogin={() => { setError(null); setUseForm(true); }} />
      {rememberedEnded && <p className="inline-notice" role="status">{messages.accessRememberedEnded}</p>}</> : <><p className="muted">{messages.accessLoginDescription}</p>{screen?.mode === "tiles" && screen.profiles.length > 0 && <button type="button" className="tile-login-link" onClick={() => { setError(null); setUseForm(false); }}>{messages.tilesUseTiles}</button>}{entries.length > 0 && <section className="access-remembered" aria-labelledby="remembered-heading" data-testid="remembered-sign-in"><h2 id="remembered-heading" className="eyebrow">{messages.accessRememberedHeading}</h2>{entries.map(entry => <Button key={entry.employeeId} variant="secondary" disabled={pending} onClick={() => void resume(entry)}>{messages.accessResumeWithTouchId}: {entry.displayName}</Button>)}</section>}{rememberedEnded && <p className="inline-notice" role="status">{messages.accessRememberedEnded}</p>}<form onSubmit={submit} className="access-form"><FormField label={messages.accessLogin}>{id => <TextInput id={id} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={login} onChange={event => setLogin(event.target.value)} disabled={pending} required autoFocus maxLength={64} />}</FormField><PasswordInput label={messages.accessPassword} value={password} onChange={setPassword} disabled={pending} />{keychain && <div className="access-remember"><Checkbox label={messages.accessRememberMac} name="rememberMac" checked={remember} onChange={event => setRemember(event.target.checked)} disabled={pending} aria-describedby="remember-mac-help" /><p id="remember-mac-help" className="field-help">{messages.accessRememberMacHelp}</p></div>}{(error || access.error) && <p className="field-error" role="alert">{accessErrorMessage(error ?? access.error, messages)}</p>}<Button type="submit" disabled={pending} aria-busy={pending}>{pending ? messages.accessSigningIn : messages.accessSignIn}</Button></form>
      <Button variant="ghost" disabled={pending} onClick={()=>{setPassword("");setError(null);setRevealStatus("idle");setRecoveryOpen(true);}}>{messages.accessForgot}</Button>
      <Dialog open={recoveryOpen} onClose={()=>setRecoveryOpen(false)} title={messages.accessForgot} closeLabel={messages.close}>
        <h3>{messages.accessRecoveryStaffTitle}</h3><p className="dialog-copy">{messages.accessRecoveryStaff}</p>
        {recoveryOpen&&<details><summary>{messages.accessRecoveryOwnerTitle}</summary><p className="dialog-copy">{messages.accessRecoveryOwner}</p>
          <Button variant="secondary" disabled={revealStatus==="busy"} onClick={async()=>{setRevealStatus("busy");try{await access.revealRecovery();setRevealStatus("idle");}catch{setRevealStatus("manual");}}}>{messages.accessRevealRecovery}</Button>
          {revealStatus==="manual"&&<p role="status">{messages.accessManualRecovery}</p>}</details>}
        <div className="dialog-actions"><Button variant="secondary" onClick={()=>setRecoveryOpen(false)}>{messages.accessReturnLogin}</Button></div>
      </Dialog><p className="field-help">{messages.accessNoRegistration}</p></>}
  </section><AtelierScene variant="entry" lead={messages.atelierEntry} accent={messages.atelierEntryAccent} caption={messages.atelierEntryCaption}/><p className="access-footnote">{messages.accessDevelopmentNotice}</p></main></div>;
}
export function AccessDeniedScreen() {
  const { messages } = useLocalization();
  return <><PageHeader title={messages.accessDeniedTitle} description={messages.accessDeniedDescription} /><Link href="/operations" className="button button-secondary">{messages.returnHome}</Link></>;
}
