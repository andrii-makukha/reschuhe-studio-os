import type { Dictionary } from "@/localization/dictionaries/german";
import type { AccessRole } from "./access-contract";

export function accessRoleLabel(role: AccessRole, messages: Dictionary): string {
  const labels: Record<AccessRole, string> = { Admin: messages.accessRoleAdmin, Management: messages.accessRoleManagement, Reception: messages.accessRoleReception, ProcessingEmployee: messages.accessRoleProcessing };
  return labels[role];
}

export function accessEventLabel(event: string, messages: Dictionary): string {
  const labels: Record<string, string> = {
    LoginFailed: messages.accessEventLoginFailed,
    AdministratorBootstrapped: messages.accessEventBootstrapped,
    LoginSucceeded: messages.accessEventLoginSucceeded,
    LogoutCompleted: messages.accessEventLogout,
    SignInRemembered: messages.accessEventSignInRemembered,
    RememberedSignIn: messages.accessEventRememberedSignIn,
    RememberedSignInEnded: messages.accessEventRememberedSignInEnded,
    IdentityReconfirmed: messages.accessEventIdentityReconfirmed,
    StaffPasswordReset: messages.accessResetEvent,
    OwnerPasswordRecovered: messages.accessOwnerRecovered,
    PasswordChanged: messages.accessEventPasswordChanged,
    ProfileChanged: messages.accessEventProfileChanged,
    EmployeeCreated: messages.accessEventEmployeeCreated,
    EmployeeChanged: messages.accessEventEmployeeChanged,
  };
  return labels[event] ?? messages.accessAuditEvent;
}
