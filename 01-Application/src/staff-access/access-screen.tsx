"use client";

import { AtelierScene } from "@/atelier/glass-cast";
import { BrandIdentity } from "@/components/brand-identity";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useLocalization } from "@/localization/localization-provider";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button, Dialog, FormField, PageHeader, TextInput } from "@/components/ui/controls";
import { useStaffAccess, accessErrorCode } from "./access-provider";
import { accessErrorMessage } from "./access-errors";
import { PasswordInput } from "./password-input";
import type { AccessErrorCode } from "./access-contract";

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
export function AccessScreen() {
  const { messages } = useLocalization();
  const access = useStaffAccess();
  const [recoveryOpen,setRecoveryOpen]=useState(false);
  const [revealStatus,setRevealStatus]=useState<"idle"|"busy"|"manual">("idle");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AccessErrorCode | "INVALID_REQUEST" | null>(null);
  const forced = access.session?.employee.mustChangePassword === true;
  const title = access.status === "loading" ? messages.accessChecking : access.status === "unavailable" ? messages.accessUnavailableTitle : access.setupRequired ? messages.accessSetupTitle : forced ? messages.accessPasswordRequired : messages.accessLoginTitle;
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setError(null);
    const suppliedPassword = password; setPassword("");
    try { await access.login(login, suppliedPassword); setLogin(""); }
    catch (caught) { setError(accessErrorCode(caught)); }
    finally { setPending(false); }
  }
  const notice = access.notice === "expired" ? messages.accessSessionExpired : access.notice === "signedOut" ? messages.accessSignedOut : access.notice === "passwordChanged" ? messages.accessPasswordChanged : null;
  return <div className="access-page" data-testid="access-screen"><header className="access-topbar"><Link href="/login" className="brand-lockup access-brand" aria-label={messages.applicationName}><BrandIdentity name={messages.wordmark} productName={messages.productName} /></Link><LanguageSwitcher /></header><main id="main-content" className="access-main"><section className="panel access-card"><p className="eyebrow">{messages.accessStaffOnly}</p><h1 id="page-heading" tabIndex={-1}>{title}</h1>
    {notice && <p className="inline-notice access-notice" role="status">{notice}</p>}
    {access.status === "loading" ? <p className="muted" role="status">{messages.accessCheckingDescription}</p> : access.status === "unavailable" ? <><p className="field-error" role="alert">{access.transportSuspended ? messages.accessTransportUnavailable : accessErrorMessage(access.error, messages)}</p><Button variant="secondary" data-testid="access-retry" onClick={() => void access.refresh()}>{messages.retry}</Button>{access.session && <Button variant="ghost" data-testid="access-offline-signout" onClick={() => void access.logout()}>{messages.accessSignOut}</Button>}</> : access.setupRequired ? <><p className="muted">{messages.accessSetupDescription}</p><div className="inline-notice"><p>{messages.accessSetupLocalOnly}</p><p>{messages.accessSetupSteps}</p></div><p className="field-help">{messages.accessSetupPrivacy}</p><Button variant="secondary" onClick={() => void access.refresh()}>{messages.accessCheckSetup}</Button></> : forced ? <><p className="muted">{messages.accessFirstPasswordDescription}</p><PasswordChangeForm allowLogout /></> : access.session ? <><p className="muted">{messages.accessAlreadySignedIn}</p><Link href="/operations" className="button button-primary">{messages.returnHome}</Link><Button variant="ghost" onClick={() => void access.logout()}>{messages.accessSignOut}</Button></> : <><p className="muted">{messages.accessLoginDescription}</p><form onSubmit={submit} className="access-form"><FormField label={messages.accessLogin}>{id => <TextInput id={id} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={login} onChange={event => setLogin(event.target.value)} disabled={pending} required autoFocus maxLength={64} />}</FormField><PasswordInput label={messages.accessPassword} value={password} onChange={setPassword} disabled={pending} />{(error || access.error) && <p className="field-error" role="alert">{accessErrorMessage(error ?? access.error, messages)}</p>}<Button type="submit" disabled={pending} aria-busy={pending}>{pending ? messages.accessSigningIn : messages.accessSignIn}</Button></form>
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
