"use client";
import { Button } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import type { OrderMutationResult } from './order-contract';
import { orderErrorMessage } from './order-errors';
import { useOrderWorkspace } from './order-workspace-provider';
export function OrderCommandFeedback({ commandKey, onResolved, onReload }: { commandKey: string; onResolved?: (receipt: OrderMutationResult) => void; onReload?: () => void }) {
 const { messages } = useLocalization(); const workspace = useOrderWorkspace(); const command = workspace.commands[commandKey]; const error = workspace.errors[commandKey];
 return <>{command?.state === 'pending' && <p className="field-help" data-testid="order-command-pending" role="status">{messages.orderPendingDescription}</p>}{command?.state === 'unknown' && <div className="inline-notice order-command-notice" data-testid="order-unknown-result" role="alert"><h3>{messages.orderUnknownTitle}</h3><p>{messages.orderUnknownDescription}</p><Button variant="secondary" data-testid="order-retry-command" onClick={() => { void workspace.retryCommand(commandKey).then(receipt => { if (receipt) onResolved?.(receipt); }); }}>{messages.orderRetryCommand}</Button></div>}{error && <div className="inline-notice order-command-notice" data-testid={error === 'CONFLICT' || error === 'REVIEW_REQUIRED' ? 'order-conflict' : 'order-command-error'} role="alert"><p>{orderErrorMessage(error, messages)}</p>{onReload && ['CONFLICT', 'REVIEW_REQUIRED', 'IMMUTABLE_ORDER'].includes(error) && <Button variant="secondary" onClick={onReload}>{messages.orderReload}</Button>}</div>}</>;
}
