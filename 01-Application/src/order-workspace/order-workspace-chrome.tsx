"use client";
import { Button, Dialog } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { isOrderEditorDirty } from './order-editor';
import { useOrderWorkspace } from './order-workspace-provider';
export function OrderWorkspaceChrome() {
 const { messages } = useLocalization(); const workspace = useOrderWorkspace();
 const origins = [...new Set([...Object.values(workspace.forms).filter(isOrderEditorDirty).map(form => form.origin), ...Object.values(workspace.commands).map(command => command.origin), ...workspace.externalOrigins])];
 const unknown = workspace.externalPending || Object.values(workspace.commands).some(command => command.state === 'unknown');
 return <>{workspace.navigationNotice && workspace.hasDirtyDrafts && <section className="customer-unsaved-banner" data-testid="order-unsaved-notice"><p role="status">{messages.orderUnsavedNotice}</p><p>{messages.orderStoredDraftNotice}</p>{origins.map(origin => <Button key={origin} variant="secondary" onClick={() => workspace.resume(origin)}>{messages.orderReturnToForm}</Button>)}</section>}<Dialog open={workspace.pendingNavigation} onClose={workspace.stay} title={messages.orderUnsavedTitle} closeLabel={messages.close}><p className="dialog-copy">{unknown ? messages.orderUnknownDescription : messages.orderRamChanged}</p><p className="field-help">{messages.orderGlobalUnsavedDescription}</p><p className="field-help">{messages.orderStoredDraftNotice}</p><div className="dialog-actions"><Button variant="secondary" onClick={workspace.stay}>{messages.orderKeepEditing}</Button><Button onClick={workspace.discardAndNavigate}>{(Object.keys(workspace.commands).length || workspace.externalPending) ? messages.orderLeaveKeepPending : messages.orderDiscardRam}</Button></div></Dialog></>;
}
