/** Local presentation lifecycle only; no credentials, employee data or authority. */
export const accessInvalidatedEvent = "reschuhe-studio-os:access-invalidated";

/** Presentation-only business reset. Payload is an allowlisted reason, never customer data or authority. */
export const businessPrivacyResetEvent = "reschuhe-studio-os:business-private-reset";
export const businessPrivacyRecoveryEvent = "reschuhe-studio-os:business-private-recovery";
export type BusinessPrivacyFault = "UNAUTHENTICATED" | "FORBIDDEN" | "STORAGE_UNAVAILABLE" | "SCHEMA_INCOMPATIBLE";
export function businessPrivacyFault(event: Event): BusinessPrivacyFault {
 const code = event instanceof CustomEvent ? event.detail : null;
 return code === "UNAUTHENTICATED" || code === "FORBIDDEN" || code === "SCHEMA_INCOMPATIBLE" ? code : "STORAGE_UNAVAILABLE";
}
export function invalidateBusinessPrivacy(code: BusinessPrivacyFault): void { window.dispatchEvent(new CustomEvent(businessPrivacyResetEvent, { detail: code })); }
export function recoverBusinessPrivacy(): void { window.dispatchEvent(new Event(businessPrivacyRecoveryEvent)); }

/** Opaque transport loss suspends presentation; it does not revoke authority or discard exact requests. */
export const businessTransportSuspendEvent = "reschuhe-studio-os:business-transport-suspend";
export function suspendBusinessTransport(): void { window.dispatchEvent(new Event(businessTransportSuspendEvent)); }
