import type { CustomerMutationResult } from "./customer-contract";
import type { CustomerEditorDraft, PendingCustomerCommand } from "./customer-draft";

/** A malformed/lost acknowledgement is uncertain, never evidence for another create. */
export function customerReceipt(value: unknown, command: PendingCustomerCommand, draft: CustomerEditorDraft): CustomerMutationResult | null {
  if (!value || typeof value !== "object") return null;
  const receipt = value as Record<string, unknown>;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (receipt.commandId !== command.body.commandId || typeof receipt.commandId !== "string" || receipt.operation !== command.operation || receipt.kind !== draft.kind || receipt.entityType !== draft.entity
    || typeof receipt.accountId !== "string" || !uuid.test(receipt.accountId) || typeof receipt.entityId !== "string" || !uuid.test(receipt.entityId)
    || (draft.accountId !== null && receipt.accountId !== draft.accountId) || (draft.entityId !== null && receipt.entityId !== draft.entityId)
    || typeof receipt.number !== "string" || !(draft.kind === "B2C" ? /^K-\d{6,}$/ : /^ORG-\d{6,}$/).test(receipt.number)
    || typeof receipt.version !== "number" || !Number.isSafeInteger(receipt.version) || receipt.version < 1
    || typeof receipt.accountVersion !== "number" || !Number.isSafeInteger(receipt.accountVersion) || receipt.accountVersion < 1 || typeof receipt.replayed !== "boolean") return null;
  return { commandId: receipt.commandId, operation: command.operation, accountId: receipt.accountId, kind: draft.kind, number: receipt.number, entityType: draft.entity, entityId: receipt.entityId, version: receipt.version, accountVersion: receipt.accountVersion, replayed: receipt.replayed };
}
