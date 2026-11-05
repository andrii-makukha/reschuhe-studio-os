"use client";

import { Button, Dialog } from "@/components/ui/controls";
import { useLocalization } from "@/localization/localization-provider";
import { isDraftDirty } from "./customer-draft";
import { useCustomerWorkspace } from "./customer-workspace-provider";

export function CustomerWorkspaceChrome() {
  const { messages } = useLocalization();
  const workspace = useCustomerWorkspace();
  const drafts = Object.values(workspace.drafts).filter(isDraftDirty);
  const unknown = drafts.some(draft => draft.command?.state === "unknown");
  return <>{workspace.navigationNotice && drafts.length > 0 && <section className="customer-unsaved-banner" data-testid="customer-unsaved-notice" aria-label={messages.customerUnsavedTitle}><p role="status">{messages.customerUnsavedNotice}</p>{unknown && <p>{messages.customerUnknownDescription}</p>}{drafts.map(draft => <div className="customer-unsaved-row" key={draft.key}><span>{draft.entity === "unit" ? draft.values.name || messages.customerEntityUnit : draft.values.displayName || (draft.entity === "contact" ? messages.customerEntityContact : messages.customerEntityAccount)}</span><Button variant="secondary" onClick={() => workspace.resumeDraft(draft.key)}>{messages.customerReturnToForm}</Button>{!draft.command && <Button variant="ghost" onClick={() => workspace.requestNavigation(() => workspace.removeDraft(draft.key), draft.key)}>{messages.customerDiscardDraft}</Button>}</div>)}</section>}<Dialog open={workspace.pendingNavigation} onClose={workspace.stay} title={messages.customerUnsavedTitle} closeLabel={messages.close}><p className="dialog-copy">{unknown ? messages.customerUnknownDescription : messages.customerUnsavedDescription}</p><p className="field-help">{messages.customerDraftReloadWarning}</p><div className="dialog-actions"><Button variant="secondary" onClick={workspace.stay}>{messages.customerKeepEditing}</Button><Button onClick={workspace.discardAndNavigate}>{drafts.some(draft => draft.command) ? messages.orderLeaveKeepPending : messages.customerDiscardAndLeave}</Button></div></Dialog></>;
}
