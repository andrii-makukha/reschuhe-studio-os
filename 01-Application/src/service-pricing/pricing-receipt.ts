import type { PricingMutationResult } from './pricing-contract';
import type { PendingPricingCommand } from './pricing-editor';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function optionalId(value:unknown):boolean{return value===null||(typeof value==='string'&&uuid.test(value));}
export function pricingReceipt(value:unknown,command:PendingPricingCommand):PricingMutationResult|null {
 if(!value||typeof value!=='object')return null;const result=value as Record<string,unknown>;
 const commercial=['create-commercial-draft','add-selection','add-line','refresh-line','set-line-price','remove-line','accept-pricing'].includes(command.operation);
 if(result.commandId!==command.body.commandId||result.operation!==command.operation||typeof result.entityId!=='string'||!uuid.test(result.entityId)||!optionalId(result.orderId)||!optionalId(result.draftId)||!optionalId(result.acceptanceId)||typeof result.version!=='number'||!Number.isSafeInteger(result.version)||result.version<1||typeof result.replayed!=='boolean'||typeof result.alreadyAccepted!=='boolean'||(result.orderVersion!==null&&(typeof result.orderVersion!=='number'||!Number.isSafeInteger(result.orderVersion)||result.orderVersion<1)))return null;
 if(commercial?(result.orderId!==command.body.orderId||result.draftId===null):result.orderId!==null||result.draftId!==null||result.acceptanceId!==null)return null;
 if(command.operation==='accept-pricing'?(result.acceptanceId===null||result.entityId!==result.acceptanceId):result.acceptanceId!==null||result.alreadyAccepted!==false)return null;
 if(commercial&&result.orderVersion===null)return null;
 if(command.operation==='create-commercial-draft'&&result.entityId!==result.draftId)return null;
 if(command.operation==='revise-service'&&result.entityId!==command.body.serviceId)return null;
 if(['refresh-line','set-line-price','remove-line'].includes(command.operation)&&result.entityId!==command.body.lineId)return null;
 if(command.operation==='create-service'&&result.version!==1)return null;
 if(['revise-service','save-tax-configuration','publish-price','add-selection','add-line','refresh-line','set-line-price','remove-line'].includes(command.operation)&&result.version-1!==command.body.expectedVersion)return null;
 if(command.operation==='create-commercial-draft'&&result.orderVersion!==command.body.expectedOrderVersion)return null;
 if(command.operation==='accept-pricing'&&!result.alreadyAccepted&&(result.version!==command.body.expectedVersion||typeof result.orderVersion!=='number'||result.orderVersion-1!==command.body.expectedOrderVersion))return null;
 return {commandId:result.commandId as string,operation:command.operation,entityId:result.entityId,orderId:result.orderId as string|null,draftId:result.draftId as string|null,version:result.version,orderVersion:result.orderVersion as number|null,acceptanceId:result.acceptanceId as string|null,replayed:result.replayed,alreadyAccepted:result.alreadyAccepted};
}
