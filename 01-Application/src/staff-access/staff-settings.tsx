"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useLocalization } from "@/localization/localization-provider";
import { formatDate } from "@/localization/formatting";
import type { TranslationKey } from "@/localization/dictionaries/german";
import { Badge, Button, Checkbox, DataTable, Dialog, FormField, Select, TextInput, type Column } from "@/components/ui/controls";
import { LanguageSwitcher } from "@/components/language-switcher";
import { accessRoles, operatorRoles, type AccessEmployee, type AccessErrorCode, type AccessLocale, type AccessRole, type SecurityEventView } from "./access-contract";
import { useStaffAccess, accessErrorCode, AccessRequestError } from "./access-provider";
import { accessErrorMessage } from "./access-errors";
import { PasswordChangeForm } from "./access-screen";
import { PhotoRequests } from "@/passport/photo-requests";
import { CameraDevices } from "./camera-devices";
import { PasswordInput } from "./password-input";
import { accessEventLabel, accessRoleLabel } from "./access-labels";

function RoleFields({ roles, onChange, disabled, choices }: { choices: readonly AccessRole[]; roles: readonly AccessRole[]; onChange: (roles: AccessRole[]) => void; disabled: boolean }) {
  const { messages } = useLocalization();
  const descriptions: Record<AccessRole, string> = { Admin: messages.accessRoleAdminDescription, Management: messages.accessRoleManagementDescription, Reception: messages.accessRoleReceptionDescription, ProcessingEmployee: messages.accessRoleProcessingDescription };
  return <fieldset className="access-role-fields" disabled={disabled}><legend>{messages.accessRoles}</legend><p className="field-help">{messages.accessRolesHelp}</p>{choices.map(role => <div key={role} className="access-role-choice"><Checkbox label={accessRoleLabel(role, messages)} checked={roles.includes(role)} onChange={event => onChange(event.target.checked ? [...roles, role] : roles.filter(item => item !== role))} /><p className="field-help">{descriptions[role]}</p></div>)}</fieldset>;
}
function OwnProfile({ onReload }: { onReload: () => Promise<void> }) {
  const { messages } = useLocalization();
  const { session, mutate } = useStaffAccess();
  const employee = session!.employee;
  const [displayName, setDisplayName] = useState(employee.displayName);
  const [version, setVersion] = useState(employee.version);
  const [originalName, setOriginalName] = useState(employee.displayName);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AccessErrorCode | "INVALID_REQUEST" | null>(null);
  const [saved, setSaved] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setPending(true); setError(null); setSaved(false);
    try {
      const data = await mutate<{ session: NonNullable<typeof session> }>("profile", { displayName, locale: employee.locale, expectedVersion: employee.displayName === originalName ? employee.version : version, commandId: crypto.randomUUID() });
      setVersion(data.session.employee.version); setDisplayName(data.session.employee.displayName); setOriginalName(data.session.employee.displayName); setSaved(true);
    } catch (caught) { setError(accessErrorCode(caught)); }
    finally { setPending(false); }
  }
  async function reloadProfile() { setPending(true); await onReload(); setPending(false); }
  return <section className="panel"><h2>{messages.accessOwnProfile}</h2><p className="field-help">{messages.accessProfileDescription}</p><form onSubmit={submit} className="access-profile-form"><FormField label={messages.accessDisplayName}>{id => <TextInput id={id} name="displayName" autoComplete="name" value={displayName} onChange={event => { setDisplayName(event.target.value); setSaved(false); }} required disabled={pending} />}</FormField><p className="field-help">{messages.accessLogin}: <span className="technical-id">{employee.login}</span></p><div className="access-inline-actions"><Button type="submit" disabled={pending} aria-busy={pending}>{pending ? messages.accessSaving : messages.accessSaveProfile}</Button>{error === "CONFLICT" && <Button variant="secondary" onClick={() => void reloadProfile()} disabled={pending}>{messages.accessReload}</Button>}</div>{error && <p className="field-error" role="alert">{accessErrorMessage(error, messages)}</p>}{saved && <p className="inline-notice" role="status">{messages.accessProfileSaved}</p>}</form><div className="access-profile-language"><p>{messages.languageLabel}</p><LanguageSwitcher /><p className="field-help">{messages.accessLocaleHelp}</p></div></section>;
}
type EditorState = { kind: "create" } | { kind: "edit"; employee: AccessEmployee } | null;
type ProtectedCommand = () => Promise<void>;
function EmployeeEditor({ editor, pending, onClose, onSubmit, operatorsOnly }: { operatorsOnly: boolean; editor: EditorState; pending: boolean; onClose: () => void; onSubmit: (body: { login: string; displayName: string; locale: AccessLocale; roles: AccessRole[]; password: string; active: boolean }) => void }) {
  const { messages } = useLocalization();
  const existing = editor?.kind === "edit" ? editor.employee : null;
  const [login, setLogin] = useState(existing?.login ?? "");
  const [displayName, setDisplayName] = useState(existing?.displayName ?? "");
  const [locale, setLocale] = useState<AccessLocale>(existing?.locale ?? "de");
  const [roles, setRoles] = useState<AccessRole[]>([...(existing?.roles ?? ["ProcessingEmployee"])]);
  const [active, setActive] = useState(existing?.active ?? true);
  const [password, setPassword] = useState("");
  const [invalid, setInvalid] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault(); setInvalid(false);
    if (!roles.length) { setInvalid(true); return; }
    const payload = { login, displayName, locale, roles, password, active };
    setPassword(""); onSubmit(payload);
  }
  return <form onSubmit={submit} className="access-form"><FormField label={messages.accessLogin}>{id => <TextInput id={id} name="employeeLogin" autoComplete="off" value={login} onChange={event => setLogin(event.target.value)} readOnly={!!existing} disabled={pending} required maxLength={64} />}</FormField><FormField label={messages.accessDisplayName}>{id => <TextInput id={id} name="employeeDisplayName" autoComplete="off" value={displayName} onChange={event => setDisplayName(event.target.value)} disabled={pending || operatorsOnly} required />}</FormField><FormField label={messages.languageLabel}>{id => <Select id={id} value={locale} onChange={event => setLocale(event.target.value as AccessLocale)} disabled={pending || operatorsOnly}><option value="de">{messages.germanLanguage}</option><option value="ru">{messages.russianLanguage}</option></Select>}</FormField><RoleFields choices={operatorsOnly ? operatorRoles : accessRoles} roles={roles} onChange={setRoles} disabled={pending} />{existing ? <Checkbox label={messages.accessActive} checked={active} onChange={event => setActive(event.target.checked)} disabled={pending} /> : <><PasswordInput label={messages.accessTemporaryPassword} value={password} onChange={setPassword} autoComplete="new-password" help={messages.accessPasswordHelp} disabled={pending} name="temporaryPassword" /><p className="inline-notice">{messages.accessTemporaryPasswordNotice}</p></>}{invalid && <p className="field-error" role="alert">{messages.accessChooseRole}</p>}<div className="dialog-actions"><Button variant="ghost" onClick={() => { setPassword(""); onClose(); }} disabled={pending}>{messages.accessCancel}</Button><Button type="submit" disabled={pending} aria-busy={pending}>{pending ? messages.accessSaving : existing ? messages.accessSaveEmployee : messages.accessCreateEmployee}</Button></div></form>;
}

export function StaffSettings() {
  const { messages, locale } = useLocalization();
  const { session, read, mutate, refresh, hasPermission } = useStaffAccess();
  const [profileEpoch, setProfileEpoch] = useState(0);
  const operatorsOnly = hasPermission("staff:operator-access") && !hasPermission("staff:manage");
  const canRead = hasPermission("staff:read") || operatorsOnly;
  const staffHeading = operatorsOnly ? messages.accessOperatorsHeading : messages.accessStaffHeading;
  const canManage = hasPermission("staff:manage");
  const canReadEvents = hasPermission("security:read");
  const [employees, setEmployees] = useState<readonly AccessEmployee[]>([]);
  const [events, setEvents] = useState<readonly SecurityEventView[]>([]);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<AccessErrorCode | "INVALID_REQUEST" | null>(null);
  const [success, setSuccess] = useState<TranslationKey | null>(null);
  const [resetTarget,setResetTarget]=useState<AccessEmployee|null>(null);
  const [temporary,setTemporary]=useState("");
  const [editor, setEditor] = useState<EditorState>(null);
  const [challengeOpen, setChallengeOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [challengeError, setChallengeError] = useState<AccessErrorCode | "INVALID_REQUEST" | null>(null);
  const pendingCommand = useRef<ProtectedCommand | null>(null);
  const loadLists = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      await Promise.all([
        canRead ? read<{ employees: AccessEmployee[] }>(operatorsOnly ? "operators" : "employees").then(data => setEmployees(data.employees)) : Promise.resolve(),
        canReadEvents ? read<{ events: SecurityEventView[] }>("security-events").then(data => setEvents(data.events)) : Promise.resolve(),
      ]);
    } catch (caught) { setError(accessErrorCode(caught)); }
    finally { setLoading(false); }
  }, [canRead, canReadEvents, operatorsOnly, read]);
  useEffect(() => { let disposed = false; queueMicrotask(() => { if (!disposed) void loadLists(); }); return () => { disposed = true; pendingCommand.current = null; }; }, [loadLists]);
  async function execute(command: ProtectedCommand) {
    setPending(true); setError(null); setSuccess(null);
    try { await command(); }
    catch (caught) {
      if (caught instanceof AccessRequestError && caught.code === "REAUTHENTICATION_REQUIRED") { pendingCommand.current = command; setChallengeError(null); setChallengeOpen(true); }
      else setError(accessErrorCode(caught));
    } finally { setPending(false); }
  }
  async function reauthenticate(event: FormEvent) {
    event.preventDefault(); setPending(true); setChallengeError(null);
    const suppliedPassword = currentPassword; setCurrentPassword("");
    try {
      await mutate("reauthenticate", { currentPassword: suppliedPassword });
      const command = pendingCommand.current;
      pendingCommand.current = null; setChallengeOpen(false);
      if (command) {
        try { await command(); } catch (caught) { setError(accessErrorCode(caught)); }
      }
    } catch (caught) { setChallengeError(accessErrorCode(caught)); }
    finally { setPending(false); }
  }
  function submitEmployee(body: { login: string; displayName: string; locale: AccessLocale; roles: AccessRole[]; password: string; active: boolean }) {
    const selected = editor;
    if (!selected) return;
    const commandId = crypto.randomUUID();
    void execute(async () => {
      if (selected.kind === "create") {
        await mutate("create-employee", { login: body.login, displayName: body.displayName, locale: body.locale, roles: body.roles, password: body.password, commandId });
        setSuccess("accessEmployeeCreated");
      } else {
        await mutate("update-employee", { id: selected.employee.id, displayName: body.displayName, locale: body.locale, roles: body.roles, active: body.active, expectedVersion: selected.employee.version, commandId });
        setSuccess("accessEmployeeUpdated");
      }
      setEditor(null); await loadLists();
    });
  }
  function resetStaff(event:FormEvent) {
    event.preventDefault();
    if(!resetTarget||pending)return;
    const payload={id:resetTarget.id,expectedVersion:resetTarget.version,password:temporary,commandId:crypto.randomUUID()};
    setTemporary("");
    void execute(async()=>{
      await mutate("reset-staff-password",payload);
      setResetTarget(null);setSuccess("accessResetDone");await loadLists();
    });
  }
  if (!session) return null;
  const columns: Column<AccessEmployee>[] = [
    { id: "name", heading: messages.accessDisplayName, render: employee => <><strong>{employee.displayName}</strong><span className="cell-detail">{employee.login}</span></> },
    { id: "roles", heading: messages.accessRoles, render: employee => <div className="access-role-badges">{employee.roles.map(role => <Badge key={role}>{accessRoleLabel(role, messages)}</Badge>)}</div> },
    { id: "locale", heading: messages.languageLabel, render: employee => employee.locale === "de" ? messages.germanLanguage : messages.russianLanguage },
    { id: "active", heading: messages.accessAccountState, render: employee => <><Badge tone={employee.active ? "success" : "neutral"}>{employee.active ? messages.accessActive : messages.accessInactive}</Badge>{employee.mustChangePassword && <p className="cell-detail">{messages.accessTemporaryPasswordState}</p>}</> },
  ];
  if (canManage || operatorsOnly) columns.push({ id: "actions", heading: messages.accessAccountActions, render: employee => <><Button variant="ghost" onClick={() => { setEditor({ kind: "edit", employee }); setError(null); setSuccess(null); }} disabled={pending}>{messages.accessEditEmployee}</Button>
    {employee.canIssueTemporaryPassword&&<Button variant="ghost" disabled={pending} onClick={()=>{setTemporary("");setError(null);setSuccess(null);setResetTarget(employee);}}>{messages.accessIssuePassword}</Button>}</> });
  return <div className="staff-settings" data-testid="staff-settings"><OwnProfile key={`${session.employee.id}:${profileEpoch}`} onReload={async () => { await refresh(); setProfileEpoch(value => value + 1); }} /><section className="panel"><h2>{messages.accessChangePassword}</h2><p className="field-help">{messages.accessPasswordChangeDescription}</p><PasswordChangeForm /></section>
    {canRead && <section className="panel panel-table"><div className="section-heading"><div><h2>{staffHeading}</h2><p className="muted">{operatorsOnly ? messages.accessOperatorsHelp : messages.accessStaffDescription}</p></div><div className="access-inline-actions"><Button variant="secondary" onClick={() => void loadLists()} disabled={loading || pending}>{messages.accessReload}</Button>{canManage && <Button onClick={() => { setEditor({ kind: "create" }); setError(null); setSuccess(null); }} disabled={pending}>{messages.accessCreateEmployee}</Button>}</div></div>{loading ? <p className="access-table-message" role="status">{messages.accessLoadingEmployees}</p> : employees.length ? <DataTable caption={staffHeading} columns={columns} rows={employees} selectedId={session.employee.id} /> : <p className="access-table-message">{messages.accessNoEmployees}</p>}</section>}
    {error && <p className="inline-notice field-error" role="alert">{accessErrorMessage(error, messages)}</p>}{success && <p className="inline-notice" role="status">{messages[success]}</p>}
    {session.permissions.includes("privacy:review") && <PhotoRequests key={`privacy-${session.contextId}`}/>}
    {canRead && <CameraDevices key={session.contextId} employees={employees}/>}
    {canReadEvents && <section className="panel"><div className="section-heading"><div><h2>{messages.accessSecurityEvents}</h2><p className="muted">{messages.accessSecurityEventsDescription}</p></div><Button variant="secondary" onClick={() => void loadLists()} disabled={loading || pending}>{messages.accessReload}</Button></div>{events.length ? <ul className="access-audit-list">{events.map(event => <li key={event.id}><time dateTime={new Date(event.occurredAt).toISOString()}>{formatDate(event.occurredAt, locale, { dateStyle: "short", timeStyle: "short" })}</time><div><strong>{accessEventLabel(event.event, messages)}</strong><details><summary>{messages.accessAuditDetails}</summary><code>{event.event}</code><small>{event.reason}</small></details></div><span>{messages.accessAuditActor}: {event.actorId ? employees.find(employee => employee.id === event.actorId)?.displayName ?? event.actorId : messages.accessSystemActor}{event.targetId && <small>{messages.accessAuditTarget}: {employees.find(employee => employee.id === event.targetId)?.displayName ?? event.targetId}</small>}</span></li>)}</ul> : <p className="muted">{messages.accessNoSecurityEvents}</p>}</section>}
    <Dialog open={resetTarget!==null} title={messages.accessIssuePassword} closeLabel={messages.close} onClose={()=>{if(!pending){setResetTarget(null);setTemporary("");}}}>
      {resetTarget&&<form onSubmit={resetStaff} className="access-form"><strong>{resetTarget.displayName} · {resetTarget.login}</strong>
        <p className="dialog-copy">{messages.accessResetTip}</p>
        <PasswordInput label={messages.accessTemporaryPassword} name="temporaryPassword" value={temporary} onChange={setTemporary} disabled={pending} autoComplete="new-password" help={messages.accessPasswordHelp}/>
        {error&&<p className="field-error" role="alert">{accessErrorMessage(error,messages)}</p>}
        <Button type="submit" disabled={pending}>{messages.accessIssuePassword}</Button></form>}
    </Dialog>
    <Dialog open={editor !== null} onClose={() => { if (!pending) setEditor(null); }} title={editor?.kind === "edit" ? messages.accessEditEmployee : messages.accessCreateEmployee} closeLabel={messages.close}>{editor && <EmployeeEditor operatorsOnly={operatorsOnly} key={editor.kind === "edit" ? `${editor.employee.id}:${editor.employee.version}` : "create"} editor={editor} pending={pending} onClose={() => setEditor(null)} onSubmit={submitEmployee} />}{error && <p className="field-error" role="alert">{accessErrorMessage(error, messages)}</p>}{error === "CONFLICT" && <Button variant="secondary" onClick={() => { setEditor(null); void loadLists(); }}>{messages.accessReload}</Button>}</Dialog>
    <Dialog open={challengeOpen} onClose={() => { if (!pending) { setChallengeOpen(false); pendingCommand.current = null; setCurrentPassword(""); } }} title={messages.accessConfirmIdentity} closeLabel={messages.close}><p className="dialog-copy">{messages.accessReauthenticationRequired}</p><form onSubmit={reauthenticate} className="access-form"><PasswordInput label={messages.accessCurrentPassword} value={currentPassword} onChange={setCurrentPassword} disabled={pending} autoFocus />{challengeError && <p className="field-error" role="alert">{accessErrorMessage(challengeError, messages)}</p>}<Button type="submit" disabled={pending} aria-busy={pending}>{pending ? messages.accessChecking : messages.accessConfirmAndContinue}</Button></form></Dialog>
  </div>;
}
