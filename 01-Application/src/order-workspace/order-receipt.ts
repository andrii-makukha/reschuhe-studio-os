import type { OrderMutationResult } from './order-contract';
import type { PendingOrderCommand } from './order-editor';
/** Only a validated, matching acknowledgement may release a command or its RAM form. */
export function orderReceipt(value: unknown, command: PendingOrderCommand): OrderMutationResult | null {
 if (!value || typeof value !== 'object') return null;
 const receipt = value as Record<string, unknown>;
 const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 if (receipt.commandId !== command.body.commandId || receipt.operation !== command.operation || typeof receipt.commandId !== 'string' || !uuid.test(receipt.commandId)
  || typeof receipt.orderId !== 'string' || !uuid.test(receipt.orderId) || (command.operation !== 'create-draft' && receipt.orderId !== command.body.id)
  || typeof receipt.version !== 'number' || !Number.isSafeInteger(receipt.version) || receipt.version < 1 || typeof receipt.replayed !== 'boolean' || typeof receipt.alreadyRegistered !== 'boolean'
  || (receipt.itemId !== null && (typeof receipt.itemId !== 'string' || !uuid.test(receipt.itemId)))
  || (command.operation === 'register-order' ? !((receipt.lifecycle === 'Registered') || (receipt.lifecycle === 'Accepted' && receipt.alreadyRegistered === true)) || typeof receipt.number !== 'string' || !/^RS-\d{4,}-[CB]-\d{4,}$/.test(receipt.number) : receipt.lifecycle !== 'Draft' || receipt.number !== null)
  || (['add-item', 'update-item', 'remove-item'].includes(command.operation) ? receipt.itemId === null : receipt.itemId !== null)
  || ((command.operation === 'update-item' || command.operation === 'remove-item') && receipt.itemId !== command.body.itemId)) return null;
 return { commandId: receipt.commandId, operation: command.operation, orderId: receipt.orderId, version: receipt.version, number: receipt.number as string | null, lifecycle: command.operation === 'register-order' ? receipt.lifecycle as 'Registered' | 'Accepted' : 'Draft', itemId: receipt.itemId as string | null, replayed: receipt.replayed, alreadyRegistered: receipt.alreadyRegistered };
}
