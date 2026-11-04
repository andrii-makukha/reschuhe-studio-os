import type { Dictionary } from "@/localization/dictionaries/german";
import type { AccessErrorCode } from "./access-contract";

export function accessErrorMessage(code: AccessErrorCode | "INVALID_REQUEST" | null, messages: Dictionary): string | null {
  if (!code) return null;
  const labels: Record<AccessErrorCode | "INVALID_REQUEST", string> = {
    INVALID_INPUT: messages.accessInvalidInput,
    INVALID_REQUEST: messages.accessInvalidRequest,
    INVALID_CREDENTIALS: messages.accessInvalidCredentials,
    RATE_LIMITED: messages.accessRateLimited,
    UNAUTHENTICATED: messages.accessSessionExpired,
    FORBIDDEN: messages.accessDeniedDescription,
    REAUTHENTICATION_REQUIRED: messages.accessReauthenticationRequired,
    PASSWORD_CHANGE_REQUIRED: messages.accessPasswordRequired,
    CONFLICT: messages.accessConflict,
    LAST_ADMINISTRATOR: messages.accessLastAdministrator,
    ALREADY_BOOTSTRAPPED: messages.accessAlreadyConfigured,
    SETUP_REQUIRED: messages.accessSetupDescription,
    STORAGE_UNAVAILABLE: messages.accessStorageUnavailable,
    SCHEMA_INCOMPATIBLE: messages.accessSchemaIncompatible,
  };
  return labels[code] ?? messages.accessStorageUnavailable;
}
