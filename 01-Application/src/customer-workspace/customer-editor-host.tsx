"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useWorkspace } from "@/workspaces/workspace-provider";
import { Button } from "@/components/ui/controls";
import { MotionRegion } from "@/motion/motion-region";
import { useLocalization } from "@/localization/localization-provider";
import type { CustomerAccount, CustomerDuplicates, CustomerMutationResult, OrganizationChildResult, OrganizationContact, OrganizationalUnit } from "./customer-contract";
import { accountFormValues, contactFormValues, unitFormValues, type CustomerEditorDraft, type PendingCustomerCommand } from "./customer-draft";
import { customerPath, draftCommand } from "./customer-draft-commands";
import { AccountFields, ContactFields, UnitFields, validateCustomerDraft, type CustomerFieldIssue } from "./customer-fields";
import { OrganizationUnitPicker } from "./organization-unit-picker";
import { customerErrorMessage } from "./customer-errors";
import { customerReceipt } from "./customer-receipt";
import { CustomerRequestError, useCustomerWorkspace } from "./customer-workspace-provider";

function EditorContent({ draft }: { draft: CustomerEditorDraft }) {
  const { messages } = useLocalization();
  const workspace = useCustomerWorkspace();
  const router = useRouter();
  const [working, setWorking] = useState(false);
  const alive = useRef(true);
  const duplicateRead = useRef<AbortController | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; duplicateRead.current?.abort(); }; }, []);
  const [issues, setIssues] = useState<CustomerFieldIssue[]>([]);
  const [error, setError] = useState<CustomerRequestError["code"] | null>(null);
  const [duplicates, setDuplicates] = useState<CustomerDuplicates | null>(null);
  const unknown = draft.command?.state === "unknown";
  const locked = working || !!draft.command;
  const archive = draft.archiveTarget !== undefined;
  function change(next: CustomerEditorDraft) { workspace.putDraft(next); setIssues([]); setError(null); setDuplicates(null); }
  async function execute(command: PendingCustomerCommand) {
    if (!workspace.beginCommand(draft, command)) return; setWorking(true); setError(null);
    try {
      const response = await workspace.request<CustomerMutationResult>(command.operation, command.body);
      const receipt = customerReceipt(response, command, draft);
      if (!receipt) throw new CustomerRequestError("STORAGE_UNAVAILABLE", true);
      const present = alive.current && workspace.ownsCommand(draft.key, command) && workspace.canPresentResult() && window.location.pathname === draft.origin.split("?")[0];
      workspace.committed(draft.key, receipt);
      if (present && draft.entity === "account" && !draft.entityId && !archive) router.push(customerPath(receipt.kind, receipt.accountId));
    } catch (caught) {
      if (!(caught instanceof CustomerRequestError)) { workspace.updateCommand(draft.key, command, "unknown"); setError("STORAGE_UNAVAILABLE"); return; }
      if (caught.code === "ABORTED") return;
      setError(caught.code);
      if (caught.uncertain) workspace.updateCommand(draft.key, command, "unknown");
      else if (!["UNAUTHENTICATED", "FORBIDDEN", "STORAGE_UNAVAILABLE", "SCHEMA_INCOMPATIBLE"].includes(caught.code)) {
        if (caught.code === "DUPLICATE_REVIEW_REQUIRED" && draft.entity === "account") {
          const controller = new AbortController(); duplicateRead.current?.abort(); duplicateRead.current = controller;
          try {
            const candidates = await workspace.request<CustomerDuplicates>("duplicates", { kind: draft.kind, displayName: draft.values.displayName, phone: draft.values.phone || null, email: draft.values.email || null, ...(draft.entityId ? { excludeAccountId: draft.entityId } : {}) }, { signal: controller.signal });
            if (alive.current && workspace.ownsCommand(draft.key, command)) setDuplicates(candidates);
          } catch { /* No stale candidate panel is restored after discard/navigation. */ }
          finally { workspace.updateCommand(draft.key, command, null); }
        } else workspace.updateCommand(draft.key, command, null);
      }
    } finally { setWorking(false); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (locked) return;
    const invalid = archive ? [] : validateCustomerDraft(draft); setIssues(invalid); setError(null);
    if (invalid.length) { const form = event.currentTarget; requestAnimationFrame(() => { if (form.isConnected) { const input = form.querySelector<HTMLInputElement>("[aria-invalid=true]"); input?.closest("details")?.setAttribute("open", ""); input?.focus(); } }); return; }
    if (draft.entity === "account" && !archive) {
      setWorking(true);
      const controller = new AbortController(); duplicateRead.current?.abort(); duplicateRead.current = controller;
      try {
        const candidates = await workspace.request<CustomerDuplicates>("duplicates", { kind: draft.kind, displayName: draft.values.displayName, phone: draft.values.phone || null, email: draft.values.email || null, ...(draft.entityId ? { excludeAccountId: draft.entityId } : {}) }, { signal: controller.signal });
        if (!alive.current || controller.signal.aborted) return;
        setDuplicates(candidates);
        if (candidates.items.length) return;
      } catch (caught) { if (caught instanceof CustomerRequestError && caught.code !== "ABORTED") setError(caught.code); return; }
      finally { setWorking(false); }
    }
    if (alive.current && workspace.canPresentResult() && window.location.pathname === draft.origin.split("?")[0]) await execute(draftCommand(draft));
  }
  async function reload() {
    if (!draft.entityId && (draft.entity === "account" || !draft.accountId)) return;
    setWorking(true); setError(null); setIssues([]); setDuplicates(null);
    void (async () => {
        try {
          if (!draft.entityId && draft.accountId && draft.entity !== "account") {
            const organization = await workspace.request<CustomerAccount>("get", { kind: "B2B", id: draft.accountId });
            workspace.replaceDraft(draft, { ...draft, accountVersion: organization.version, command: null });
          } else if (draft.entity === "account") {
            const account = await workspace.request<CustomerAccount>("get", { kind: draft.kind, id: draft.entityId });
            const values = accountFormValues(account); workspace.replaceDraft(draft, { ...draft, values, original: values, version: account.version, accountVersion: account.version, command: null });
          } else if (draft.entity === "contact") {
            const result = await workspace.request<OrganizationChildResult<OrganizationContact>>("contact", { organizationId: draft.accountId, id: draft.entityId });
            const values = contactFormValues(result.item); workspace.replaceDraft(draft, { ...draft, values, original: values, version: result.item.version, accountVersion: result.accountVersion, command: null });
          } else {
            const result = await workspace.request<OrganizationChildResult<OrganizationalUnit>>("unit", { organizationId: draft.accountId, id: draft.entityId });
            const values = unitFormValues(result.item); workspace.replaceDraft(draft, { ...draft, values, original: values, version: result.item.version, accountVersion: result.accountVersion, command: null });
          }
        } catch { /* Safe provider-level error/recovery owns unavailable data. */ }
        finally { setWorking(false); }
      })();
  }
  const fields = draft.entity === "account" ? <AccountFields kind={draft.kind} values={draft.values} onChange={values => change({ ...draft, values })} issues={issues} disabled={locked} /> : draft.entity === "contact" ? <ContactFields values={draft.values} onChange={values => change({ ...draft, values })} issues={issues} disabled={locked} unitPicker={<OrganizationUnitPicker organizationId={draft.accountId!} value={draft.values.unitId} onChange={unitId => change({ ...draft, values: { ...draft.values, unitId } })} label={messages.organizationUnit} disabled={locked} />} /> : <UnitFields values={draft.values} onChange={values => change({ ...draft, values })} issues={issues} disabled={locked} parentPicker={<OrganizationUnitPicker organizationId={draft.accountId!} value={draft.values.parentId} onChange={parentId => change({ ...draft, values: { ...draft.values, parentId } })} label={messages.customerParentUnit} excludeId={draft.entityId ?? undefined} parent disabled={locked} />} />;
  return <>{!draft.entityId && draft.entity === "account" && <p className="field-help">{messages.customerNumberAfterSave}</p>}<form noValidate onSubmit={submit} className="customer-editor-form">{archive ? <p className="dialog-copy">{draft.archiveTarget ? messages.customerArchiveDescription : messages.customerRestoreDescription}</p> : fields}{unknown && <div className="inline-notice" data-testid="customer-unknown-result" role="status"><h3>{messages.customerUnknownTitle}</h3><p>{messages.customerUnknownDescription}</p><div className="access-inline-actions"><Button data-testid="customer-retry-command" disabled={working} onClick={() => { if (draft.command) void execute({ ...draft.command, state: "submitting" }); }}>{messages.customerRetrySameCommand}</Button><Button variant="secondary" onClick={() => { workspace.keepDraftAndClose(); router.push(customerPath(draft.kind)); }}>{messages.customerCheckList}</Button></div></div>}{error === "CONFLICT" && <div className="inline-notice" data-testid="customer-conflict" role="alert"><h3>{messages.customerConflictTitle}</h3><p>{messages.customerConflictDescription}</p><Button variant="secondary" onClick={() => void reload()}>{draft.entityId ? messages.customerLoadLatest : messages.accessReload}</Button></div>}{error && error !== "CONFLICT" && !unknown && <p className="field-error" role="alert">{customerErrorMessage(error, messages)}</p>}{duplicates && duplicates.items.length > 0 && !locked && <section className="customer-duplicate-review" data-testid="customer-duplicate-review"><h3>{messages.customerDuplicateTitle}</h3><p>{messages.customerDuplicateDescription}</p><ul>{duplicates.items.map(candidate => <li key={candidate.customer.id}><strong>{candidate.customer.displayName}</strong><span className="technical-id">{candidate.customer.number}</span><p>{candidate.reasons.map(reason => reason === "name" ? messages.customerDuplicateName : reason === "phone" ? messages.customerDuplicatePhone : messages.customerDuplicateEmail).join(" · ")}</p><Button variant="secondary" onClick={() => { workspace.removeDraft(draft.key); router.push(customerPath(candidate.customer.kind, candidate.customer.id)); }}>{messages.customerUseExisting}</Button></li>)}</ul>{duplicates.hasMore && <p>{messages.customerMoreCandidates}</p>}<Button data-testid="customer-create-separate" onClick={() => void execute(draftCommand(draft, true))}>{messages.customerCreateSeparate}</Button></section>}<p className="field-help">{messages.customerDraftReloadWarning}</p><div className="dialog-actions"><Button variant="ghost" disabled={working || draft.command?.state === "submitting"} onClick={() => workspace.requestNavigation(() => workspace.removeDraft(draft.key), draft.key)}>{messages.cancel}</Button>{!unknown && <Button type="submit" data-testid="customer-save" disabled={locked} aria-busy={working}>{working ? messages.customerSaving : archive ? draft.archiveTarget ? messages.customerArchive : messages.customerRestore : draft.entityId ? messages.customerSaveChanges : messages.customerSaveRecord}</Button>}</div></form></>;
}
function CustomerEditorPanel({ draft, title, close }: { draft: CustomerEditorDraft; title: string; close: () => void }) {
  const { messages } = useLocalization();
  const section = useRef<HTMLElement>(null);
  // T-004: the first field takes the focus in the same commit that shows the panel, before the next key event. A tag
  // scanner types a whole code within milliseconds; with a frame's delay its first characters went to the button.
  useLayoutEffect(() => {
    const panel = section.current;
    if (!panel || panel.contains(document.activeElement)) return;
    panel.scrollIntoView({ block: "start", behavior: "auto" });
    (panel.querySelector<HTMLInputElement>("input:not(:disabled)") ?? panel.querySelector<HTMLButtonElement>("button"))?.focus({ preventScroll: true });
  }, [draft.key, draft.version]);
  return <MotionRegion intent="panel" className="panel customer-editor-panel"><section ref={section} data-testid="customer-editor" aria-labelledby="customer-editor-heading"><div className="section-heading"><h2 id="customer-editor-heading">{title}</h2><Button variant="ghost" onClick={close} disabled={draft.command?.state === "submitting"}>{messages.close}</Button></div><EditorContent key={`${draft.key}:${draft.version ?? "new"}`} draft={draft} /></section></MotionRegion>;
}
export function CustomerEditorHost() {
  const { messages } = useLocalization(); const workspace = useCustomerWorkspace();
  const { enabled: demo } = useWorkspace();
  const draft = workspace.activeEditor ? workspace.drafts[workspace.activeEditor] : undefined;
  const title = !draft ? messages.customerEditRecord : draft.archiveTarget !== undefined ? draft.archiveTarget ? messages.customerArchiveTitle : messages.customerRestoreTitle : draft.entity === "contact" ? draft.entityId ? messages.customerEditContact : messages.customerAddContact : draft.entity === "unit" ? draft.entityId ? messages.customerEditUnit : messages.customerAddUnit : draft.entityId ? messages.customerEditRecord : draft.kind === "B2C" ? messages.customerNewPrivate : messages.customerNewOrganization;
  const close = () => { if (draft && draft.command?.state !== "submitting") workspace.requestNavigation(() => workspace.removeDraft(draft.key), draft.key); };
  return draft && workspace.ready && !demo ? <CustomerEditorPanel key={draft.key} draft={draft} title={title} close={close} /> : null;
}
