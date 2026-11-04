import type { CustomerAccount, CustomerKind, CustomerOperation, OrganizationalUnit, OrganizationContact } from "./customer-contract";

export type AccountFormValues = { displayName: string; firstName: string; lastName: string; legalName: string; tradingName: string; phone: string; email: string; street: string; houseNumber: string; addressExtra: string; postalCode: string; city: string; countryCode: string };
export type ContactFormValues = { displayName: string; firstName: string; lastName: string; roleLabel: string; phone: string; email: string; unitId: string; isPrimary: boolean };
export type UnitFormValues = { name: string; parentId: string };
export type PendingCustomerCommand = { readonly operation: CustomerOperation; readonly body: Readonly<Record<string, unknown>>; readonly state: "submitting" | "unknown" };
type DraftBase = { key: string; origin: string; kind: CustomerKind; accountId: string | null; entityId: string | null; version: number | null; accountVersion: number | null; archiveTarget?: boolean; command: PendingCustomerCommand | null };
export type AccountEditorDraft = DraftBase & { entity: "account"; original: AccountFormValues; values: AccountFormValues };
export type ContactEditorDraft = DraftBase & { entity: "contact"; kind: "B2B"; original: ContactFormValues; values: ContactFormValues };
export type UnitEditorDraft = DraftBase & { entity: "unit"; kind: "B2B"; original: UnitFormValues; values: UnitFormValues };
export type CustomerEditorDraft = AccountEditorDraft | ContactEditorDraft | UnitEditorDraft;
export function isDraftDirty(draft: CustomerEditorDraft): boolean { return draft.command !== null || JSON.stringify(draft.values) !== JSON.stringify(draft.original); }
export function accountFormValues(account?: CustomerAccount): AccountFormValues {
  return { displayName: account?.displayName ?? "", firstName: account?.kind === "B2C" ? account.firstName ?? "" : "", lastName: account?.kind === "B2C" ? account.lastName ?? "" : "", legalName: account?.kind === "B2B" ? account.legalName ?? "" : "", tradingName: account?.kind === "B2B" ? account.tradingName ?? "" : "", phone: account?.phone ?? "", email: account?.email ?? "", street: account?.address?.street ?? "", houseNumber: account?.address?.houseNumber ?? "", addressExtra: account?.address?.addressExtra ?? "", postalCode: account?.address?.postalCode ?? "", city: account?.address?.city ?? "", countryCode: account?.address?.countryCode ?? "" };
}
export function contactFormValues(contact?: OrganizationContact): ContactFormValues {
  return { displayName: contact?.displayName ?? "", firstName: contact?.firstName ?? "", lastName: contact?.lastName ?? "", roleLabel: contact?.roleLabel ?? "", phone: contact?.phone ?? "", email: contact?.email ?? "", unitId: contact?.unitId ?? "", isPrimary: contact?.isPrimary ?? false };
}
export function unitFormValues(unit?: OrganizationalUnit): UnitFormValues { return { name: unit?.name ?? "", parentId: unit?.parentId ?? "" }; }

/** Freeze a private copy so retry cannot accidentally submit a newer form body. */
export function pendingCustomerCommand(operation: CustomerOperation, body: Record<string, unknown>): PendingCustomerCommand {
  const copy = structuredClone(body);
  const freeze = (value: unknown): void => {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
    Object.freeze(value); for (const child of Object.values(value)) freeze(child);
  };
  freeze(copy);
  return Object.freeze({ operation, body: copy, state: "submitting" as const });
}
