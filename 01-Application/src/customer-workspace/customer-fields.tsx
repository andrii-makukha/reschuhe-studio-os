"use client";

import type { ReactNode } from "react";
import { FormField, TextInput } from "@/components/ui/controls";
import { useLocalization } from "@/localization/localization-provider";
import { CUSTOMER_FIELD_LIMITS } from "./customer-contract";
import type { AccountFormValues, ContactFormValues, CustomerEditorDraft, UnitFormValues } from "./customer-draft";

export type CustomerFieldIssue = { field: string; reason: "required" | "length" | "format" };
export function validateCustomerDraft(draft: CustomerEditorDraft): CustomerFieldIssue[] {
  const issues: CustomerFieldIssue[] = [];
  for (const [field, value] of Object.entries(draft.values)) {
    if (typeof value !== "string") continue;
    const limitKey = field === "name" ? "unitName" : field;
    const limit = Reflect.get(CUSTOMER_FIELD_LIMITS, limitKey) as number | undefined;
    if (limit && Array.from(value).length > limit) issues.push({ field, reason: "length" });
  }
  const name = draft.entity === "unit" ? draft.values.name : draft.values.displayName;
  if (!name.trim()) issues.unshift({ field: draft.entity === "unit" ? "name" : "displayName", reason: "required" });
  if (draft.entity === "account" && draft.values.countryCode && !/^[A-Za-z]{2}$/.test(draft.values.countryCode)) issues.push({ field: "countryCode", reason: "format" });
  return issues;
}
export function CustomerField({ name, label, value, onChange, issues, disabled = false, required = false, help, inputMode }: { name: string; label: string; value: string; onChange: (value: string) => void; issues: readonly CustomerFieldIssue[]; disabled?: boolean; required?: boolean; help?: string; inputMode?: "email" | "tel" }) {
  const { messages } = useLocalization();
  const issue = issues.find(item => item.field === name);
  const error = issue ? issue.reason === "required" ? messages.customerRequiredName : issue.reason === "length" ? messages.customerFieldTooLong : messages.customerInvalidInput : undefined;
  return <FormField label={required ? `${label} *` : label} help={help} error={error}>{(id, descriptionId) => <TextInput id={id} name={name} value={value} autoComplete="off" inputMode={inputMode} disabled={disabled} required={required} aria-invalid={!!error || undefined} aria-describedby={descriptionId} data-customer-field={name} data-testid={`customer-field-${name}`} onChange={event => onChange(event.target.value)} />}</FormField>;
}
export function AccountFields({ kind, values, onChange, issues, disabled }: { kind: "B2C" | "B2B"; values: AccountFormValues; onChange: (values: AccountFormValues) => void; issues: readonly CustomerFieldIssue[]; disabled: boolean }) {
  const { messages } = useLocalization();
  const field = (name: keyof AccountFormValues, label: string, required = false, help?: string, inputMode?: "email" | "tel") => <CustomerField key={name} name={name} label={label} value={values[name]} issues={issues} disabled={disabled} required={required} help={help} inputMode={inputMode} onChange={value => onChange({ ...values, [name]: value })} />;
  return <><p className="field-help">{messages.customerRequiredHelp}</p>{field("displayName", kind === "B2C" ? messages.customerDisplayName : messages.customerOrganizationName, true)}<div className="customer-form-pair">{field("phone", messages.customerPhone, false, undefined, "tel")}{field("email", messages.customerEmail, false, undefined, "email")}</div><details className="customer-form-details"><summary>{messages.customerMoreDetails}</summary><div className="customer-form-pair">{kind === "B2C" ? <>{field("firstName", messages.customerFirstName)}{field("lastName", messages.customerLastName)}</> : <>{field("legalName", messages.customerLegalName)}{field("tradingName", messages.customerTradingName)}</>}</div>{kind === "B2B" && <p className="field-help">{messages.customerLegalNote}</p>}<fieldset className="customer-address-fields"><legend>{messages.customerAddress}</legend><div className="customer-form-pair">{field("street", messages.customerStreet)}{field("houseNumber", messages.customerHouseNumber)}</div>{field("addressExtra", messages.customerAddressExtra)}<div className="customer-form-pair">{field("postalCode", messages.customerPostalCode)}{field("city", messages.customerCity)}</div>{field("countryCode", messages.customerCountryCode, false, messages.customerCountryHelp)}</fieldset></details></>;
}
export function ContactFields({ values, onChange, issues, disabled, unitPicker }: { values: ContactFormValues; onChange: (values: ContactFormValues) => void; issues: readonly CustomerFieldIssue[]; disabled: boolean; unitPicker: ReactNode }) {
  const { messages } = useLocalization();
  const field = (name: Exclude<keyof ContactFormValues, "isPrimary">, label: string, required = false, inputMode?: "email" | "tel") => <CustomerField key={name} name={name} label={label} value={values[name]} onChange={value => onChange({ ...values, [name]: value })} issues={issues} disabled={disabled} required={required} inputMode={inputMode} />;
  return <>{field("displayName", messages.customerDisplayName, true)}{field("roleLabel", messages.customerContactRole)}<div className="customer-form-pair">{field("phone", messages.customerPhone, false, "tel")}{field("email", messages.customerEmail, false, "email")}</div>{unitPicker}<label className="checkbox"><input type="checkbox" checked={values.isPrimary} onChange={event => onChange({ ...values, isPrimary: event.target.checked })} disabled={disabled} />{messages.customerPrimaryContact}</label><p className="field-help">{messages.customerContactRoleNotice}</p><details className="customer-form-details"><summary>{messages.customerMoreDetails}</summary><div className="customer-form-pair">{field("firstName", messages.customerFirstName)}{field("lastName", messages.customerLastName)}</div></details></>;
}
export function UnitFields({ values, onChange, issues, disabled, parentPicker }: { values: UnitFormValues; onChange: (values: UnitFormValues) => void; issues: readonly CustomerFieldIssue[]; disabled: boolean; parentPicker: ReactNode }) {
  const { messages } = useLocalization();
  return <><CustomerField name="name" label={messages.customerUnitName} value={values.name} onChange={name => onChange({ ...values, name })} issues={issues} required disabled={disabled} />{parentPicker}</>;
}
