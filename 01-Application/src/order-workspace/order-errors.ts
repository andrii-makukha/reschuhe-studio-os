import type { Dictionary } from '@/localization/dictionaries/german';
import type { OrderRequestError } from './order-workspace-provider';
export function orderErrorMessage(code: OrderRequestError['code'] | null | undefined, messages: Dictionary): string {
 switch (code) {
  case 'CONFLICT': return messages.orderConflict;
  case 'REVIEW_REQUIRED': return messages.orderReviewRequired;
  case 'EMPTY_ORDER': return messages.orderEmptyError;
  case 'ARCHIVED': return messages.orderArchivedError;
  case 'IMMUTABLE_ORDER': return messages.orderImmutableError;
  case 'ASSET_ACTIVE': return messages.orderAssetActiveError;
  case 'DUPLICATE_ASSET': return messages.orderDuplicateAssetError;
  case 'NOT_FOUND': return messages.orderNotFound;
  case 'INVALID_RELATION': return messages.orderRelationError;
  case 'COMMAND_EXPIRED': return messages.orderCommandExpired;
  case 'LIMIT_REACHED': return messages.customerLimitReached;
  case 'FORBIDDEN': case 'UNAUTHENTICATED': return messages.accessDeniedDescription;
  case 'INVALID_INPUT': case 'INVALID_REQUEST': return messages.orderInvalidInput;
  default: return messages.orderStorageUnavailable;
 }
}
