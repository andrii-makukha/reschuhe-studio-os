import type { EmployeePreferences } from "@/settings/settings-registry";
/** Shared presentation contract only: no database, token or password implementation. */
export const accessRoles = ["Admin", "Management", "Reception", "ProcessingEmployee"] as const;
export type AccessRole = (typeof accessRoles)[number];
export const operatorRoles = ["Reception", "ProcessingEmployee"] as const satisfies readonly AccessRole[];
export function hasOnlyOperatorRoles(roles: readonly AccessRole[]): boolean {
  return roles.length > 0 && roles.every(role => role === "Reception" || role === "ProcessingEmployee");
}
export type AccessLocale = "de" | "ru";
export type AccessWorkspace = "inventory" | "overview" | "shifts" | "customers" | "organizations" | "orders" | "processing" | "documents" | "invoices" | "communication" | "finance" | "reports" | "settings";
export type CustomerPermission = `${"customers" | "organizations"}:${"read" | "create" | "update" | "archive"}`;
export type OrderPermission = `orders:${"read" | "create" | "update" | "register"}` | `assets:${"read" | "select"}`;
export type PricingPermission = "catalog:read" | "catalog:manage" | "pricing:read" | "pricing:write" | "pricing:override" | "pricing:accept";
export type AccessPermission = "settings:read" | "settings:studio" | "settings:network" | "invoices:correct" | "documents:issue" | "payments:confirm" | "stock:manage" | "stock:use" | `workspace:${AccessWorkspace}` | "shifts:self" | "shifts:team" | "shifts:review" | "profile:write" | "staff:read" | "staff:manage" | "staff:operator-access" | "security:read" | "privacy:request" | "privacy:review" | CustomerPermission | OrderPermission | `pickup:${"read" | "place" | "issue" | "manage-locations"}` | `aftercare:${"open" | "resolve"}` | PricingPermission | `processing:${"read" | "claim" | "assign" | "transfer" | "split" | "work" | "pause-others" | "review-stop" | "quality" | "self-quality"}`;
export interface CameraDevice {
  fingerprint:string; employeeId:string; label:string; expiresAt:number; revokedAt:number|null;
}
export interface AccessEmployee {
  readonly id: string; readonly login: string; readonly displayName: string;
  readonly locale: AccessLocale; readonly roles: readonly AccessRole[];
  /** Present on staff-directory rows only; evaluated for the viewing employee. */
  readonly canIssueTemporaryPassword?: boolean;
  readonly active: boolean; readonly version: number; readonly mustChangePassword: boolean;
}
export interface AccessSession {
  readonly employee: AccessEmployee; readonly permissions: readonly AccessPermission[];
  /** Non-credential presentation epoch; different for every login, including the same employee. */
  readonly contextId: string;
  readonly expiresAt: number; readonly idleExpiresAt: number;
  /** CSRF request token only. Authentication token stays in an HttpOnly cookie. */
  readonly csrfToken: string;
  /** F73: the employee's own view (theme, menu); the language is employee.locale. */
  readonly preferences: EmployeePreferences;
}
export interface SecurityEventView {
  readonly id: string; readonly occurredAt: number; readonly event: string;
  readonly actorId: string | null; readonly targetId: string | null; readonly reason: string;
}
export type AccessErrorCode = "INVALID_INPUT" | "INVALID_CREDENTIALS" | "RATE_LIMITED" | "UNAUTHENTICATED" | "FORBIDDEN" | "REAUTHENTICATION_REQUIRED" | "PASSWORD_CHANGE_REQUIRED" | "CONFLICT" | "LAST_ADMINISTRATOR" | "ALREADY_BOOTSTRAPPED" | "SETUP_REQUIRED" | "STORAGE_UNAVAILABLE" | "SCHEMA_INCOMPATIBLE";
export type AccessApiResponse<T> = { ok: true; data: T } | { ok: false; error: AccessErrorCode | "INVALID_REQUEST" };
export interface SessionState { readonly setupRequired: boolean; readonly session: AccessSession | null; readonly loginCsrfToken: string; }

const base: readonly AccessPermission[] = ["workspace:overview", "workspace:shifts", "shifts:self", "workspace:settings", "profile:write"];
const workspacePermissions = (ids: readonly AccessWorkspace[]): AccessPermission[] => ids.map(id => `workspace:${id}` as const);
const orderPermissions: readonly OrderPermission[] = ["orders:read", "orders:create", "orders:update", "orders:register", "assets:read", "assets:select"];
const rolePermissions: Readonly<Record<AccessRole, readonly AccessPermission[]>> = {
  // F73 (owner decision 10.12.2026): Admin sees the studio settings; only Management changes them.
  Admin: [...base, "staff:read", "staff:manage", "security:read", "settings:read"],
  Management: [...base, "settings:read", "settings:studio", "settings:network", "invoices:correct", "documents:issue", "payments:confirm", "stock:manage", "stock:use", "workspace:inventory", "privacy:review", "privacy:request", "staff:operator-access", "shifts:review", "shifts:team", "aftercare:open", "aftercare:resolve", "pickup:read", "pickup:place", "pickup:issue", "pickup:manage-locations", "processing:quality", "processing:self-quality", "processing:work", "processing:pause-others", "processing:review-stop", "processing:read", "processing:claim", "processing:assign", "processing:transfer", "processing:split", ...orderPermissions, "catalog:read", "catalog:manage", "pricing:read", "pricing:write", "pricing:override", "pricing:accept", "customers:read", "customers:create", "customers:update", "customers:archive", "organizations:read", "organizations:create", "organizations:update", "organizations:archive", ...workspacePermissions(["customers", "organizations", "orders", "processing", "documents", "invoices", "communication", "finance", "reports"])],
  Reception: [...base, "documents:issue", "payments:confirm", "workspace:inventory", "privacy:request", "aftercare:open", "pickup:read", "pickup:place", "pickup:issue", ...orderPermissions, "catalog:read", "pricing:read", "pricing:write", "pricing:accept", "customers:read", "customers:create", "customers:update", "organizations:read", "organizations:create", "organizations:update", ...workspacePermissions(["customers", "organizations", "orders", "documents", "communication"])],
  ProcessingEmployee: [...base, "stock:use", "workspace:inventory", "processing:work", "workspace:processing", "processing:read", "processing:claim"],
};
export function permissionsForRoles(roles: readonly AccessRole[]): readonly AccessPermission[] {
  return [...new Set(roles.flatMap(role => rolePermissions[role]))];
}
export function hasAccessPermission(session: AccessSession | null, permission: AccessPermission): boolean {
  return session?.permissions.includes(permission) === true;
}

/** F78: the sign-in screen before anyone signs in — names and "on shift" only (owner decision 08.12.2026). */
export interface ProfileTile { readonly tileId: string; readonly name: string; readonly onShift: boolean; readonly ending: boolean; readonly remembered: string | null }
export interface SignInScreenView { readonly mode: "tiles" | "login"; readonly idleMinutes: number; readonly profiles: readonly ProfileTile[] }

