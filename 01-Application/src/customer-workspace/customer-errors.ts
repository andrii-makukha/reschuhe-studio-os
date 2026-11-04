import type { Dictionary } from "@/localization/dictionaries/german";
import { accessErrorMessage } from "@/staff-access/access-errors";
import type { CustomerErrorCode } from "./customer-contract";

export function customerErrorMessage(code: CustomerErrorCode | "INVALID_REQUEST" | "ABORTED" | null, messages: Dictionary): string | null {
  switch (code) {
    case null: case "ABORTED": return null;
    case "NOT_FOUND": return messages.customerNotFound;
    case "INVALID_RELATION": return messages.customerInvalidRelation;
    case "ARCHIVED": return messages.customerArchivedNotice;
    case "LIMIT_REACHED": return messages.customerLimitReached;
    case "COMMAND_EXPIRED": return messages.customerCommandExpired;
    case "DUPLICATE_REVIEW_REQUIRED": return messages.customerDuplicateDescription;
    case "CONFLICT": return messages.customerConflictDescription;
    case "INVALID_INPUT": return messages.customerInvalidInput;
    case "STORAGE_UNAVAILABLE": return messages.customerStorageUnavailable;
    default: return accessErrorMessage(code, messages);
  }
}
