import type { CustomerMutationResult } from "./customer-contract";
import type { CustomerEditorDraft, PendingCustomerCommand } from "./customer-draft";
export type CustomerDraftStore = Readonly<Record<string, CustomerEditorDraft>>;
export function putCustomerDraft(store: CustomerDraftStore, draft: CustomerEditorDraft): CustomerDraftStore { return { ...store, [draft.key]: draft }; }
export function removeCustomerDraft(store: CustomerDraftStore, key: string): CustomerDraftStore { const next = { ...store }; delete next[key]; return next; }
export function ownsCustomerCommand(store: CustomerDraftStore, key: string, command: Pick<PendingCustomerCommand, "operation" | "body">): boolean {
  const pending = store[key]?.command;
  return !!pending && pending.operation === command.operation && pending.body.commandId === command.body.commandId;
}
export function beginCustomerCommand(store: CustomerDraftStore, expected: CustomerEditorDraft, command: PendingCustomerCommand): CustomerDraftStore {
  return store[expected.key] === expected ? putCustomerDraft(store, { ...expected, command }) : store;
}
export function updateCustomerCommand(store: CustomerDraftStore, key: string, command: PendingCustomerCommand, state: "unknown" | null): CustomerDraftStore {
  const draft = store[key];
  if (!draft || !ownsCustomerCommand(store, key, command)) return store;
  return putCustomerDraft(store, { ...draft, command: state === null ? null : { ...draft.command!, state } });
}
export function completeCustomerCommand(store: CustomerDraftStore, key: string, receipt: CustomerMutationResult): CustomerDraftStore {
  const command = store[key]?.command;
  return command && command.operation === receipt.operation && command.body.commandId === receipt.commandId ? removeCustomerDraft(store, key) : store;
}
export function replaceUnchangedCustomerDraft(store: CustomerDraftStore, expected: CustomerEditorDraft, next: CustomerEditorDraft): CustomerDraftStore {
  return store[expected.key] === expected ? putCustomerDraft(store, next) : store;
}
