import type { CustomerAccount, CustomerKind, Organization, OrganizationContact, OrganizationalUnit } from "./customer-contract";
import { accountFormValues, contactFormValues, pendingCustomerCommand, unitFormValues, type AccountEditorDraft, type ContactEditorDraft, type CustomerEditorDraft, type PendingCustomerCommand, type UnitEditorDraft } from "./customer-draft";

export function customerPath(kind: CustomerKind, id?: string): string { return `/${kind === "B2B" ? "organizations" : "customers"}${id ? `/${encodeURIComponent(id)}` : ""}`; }
export function accountEditor(kind: CustomerKind, origin: string, account?: CustomerAccount): AccountEditorDraft {
  const values = accountFormValues(account);
  return { key: account ? `account:${account.id}` : `new:${kind}`, entity: "account", kind, accountId: account?.id ?? null, entityId: account?.id ?? null, version: account?.version ?? null, accountVersion: account?.version ?? null, original: values, values, command: null, origin };
}
export function contactEditor(organization: Organization, origin: string, contact?: OrganizationContact): ContactEditorDraft {
  const values = contactFormValues(contact);
  return { key: contact ? `contact:${contact.id}` : `new-contact:${organization.id}`, entity: "contact", kind: "B2B", accountId: organization.id, entityId: contact?.id ?? null, version: contact?.version ?? null, accountVersion: organization.version, original: values, values, command: null, origin };
}
export function unitEditor(organization: Organization, origin: string, unit?: OrganizationalUnit): UnitEditorDraft {
  const values = unitFormValues(unit);
  return { key: unit ? `unit:${unit.id}` : `new-unit:${organization.id}`, entity: "unit", kind: "B2B", accountId: organization.id, entityId: unit?.id ?? null, version: unit?.version ?? null, accountVersion: organization.version, original: values, values, command: null, origin };
}
export function archiveEditor<T extends CustomerEditorDraft>(draft: T, archived: boolean): T { return { ...draft, key: `archive:${draft.key}`, archiveTarget: archived }; }
const optional = (value: string): string | null => value.trim() ? value : null;
export function draftCommand(draft: CustomerEditorDraft, allowPossibleDuplicate = false): PendingCustomerCommand {
  const commandId = crypto.randomUUID();
  if (draft.archiveTarget !== undefined) return pendingCustomerCommand(draft.entity === "account" ? "archive-account" : draft.entity === "contact" ? "archive-contact" : "archive-unit", { commandId, id: draft.entityId, archived: draft.archiveTarget, expectedVersion: draft.version, ...(draft.entity === "account" ? { kind: draft.kind } : { organizationId: draft.accountId, expectedAccountVersion: draft.accountVersion }) });
  if (draft.entity === "account") {
    const value = draft.values;
    const address = { street: optional(value.street), houseNumber: optional(value.houseNumber), addressExtra: optional(value.addressExtra), postalCode: optional(value.postalCode), city: optional(value.city), countryCode: optional(value.countryCode) };
    const fields = { displayName: value.displayName, phone: optional(value.phone), email: optional(value.email), address: Object.values(address).some(Boolean) ? address : null, ...(draft.kind === "B2C" ? { firstName: optional(value.firstName), lastName: optional(value.lastName) } : { legalName: optional(value.legalName), tradingName: optional(value.tradingName) }), allowPossibleDuplicate };
    return pendingCustomerCommand(draft.entityId ? draft.kind === "B2C" ? "update-private" : "update-organization" : draft.kind === "B2C" ? "create-private" : "create-organization", { ...fields, commandId, ...(draft.entityId ? { id: draft.entityId, expectedVersion: draft.version } : {}) });
  }
  const common = { commandId, organizationId: draft.accountId, expectedAccountVersion: draft.accountVersion, ...(draft.entityId ? { id: draft.entityId, expectedVersion: draft.version } : {}) };
  if (draft.entity === "contact") return pendingCustomerCommand(draft.entityId ? "update-contact" : "create-contact", { ...common, displayName: draft.values.displayName, firstName: optional(draft.values.firstName), lastName: optional(draft.values.lastName), roleLabel: optional(draft.values.roleLabel), phone: optional(draft.values.phone), email: optional(draft.values.email), unitId: optional(draft.values.unitId), isPrimary: draft.values.isPrimary });
  return pendingCustomerCommand(draft.entityId ? "update-unit" : "create-unit", { ...common, name: draft.values.name, parentId: optional(draft.values.parentId) });
}
