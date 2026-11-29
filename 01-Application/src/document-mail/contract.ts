import type {PickupNotice,PickupCount} from './pickup-notice';
import type {Locale} from '@/localization/messages';
import type {CustomerKind} from '@/customer-workspace/customer-contract';

export type MailDocumentKind = 'invoice' | 'confirmation' | 'correction' | 'card';
export type MailStatus = 'submitting' | 'accepted' | 'failed' | 'unknown' | 'checkedAccepted' | 'checkedFailed';
export interface MailDocument {
  id:string; kind:MailDocumentKind; number:string; locale:Locale; issuedAt:number; invoiceId:string|null;
}
export interface MailRecipient {address:string; name:string}
export interface MailAttempt {
  id:string; documentId:string|null; number:string; kind:MailDocumentKind|'readiness'|'check'; counts?:PickupCount[]; automatic?:boolean; bodyText?:string; recipient:string; sender:string;
  locale:Locale; subject:string; employee:string; at:number; status:MailStatus;
}
export interface MailView {
  channel:CustomerKind; orderNumber:string; recipients:MailRecipient[]; documents:MailDocument[]; history:MailAttempt[];
  sender:string|null; readiness:PickupNotice|null;
}
export interface SenderProfile {address:string; host:string; port:number; username:string}
export type SenderDirectory = Record<CustomerKind,SenderProfile|null> & {legacy:string|null};
export const mailChannels = ['B2C','B2B'] as const satisfies readonly CustomerKind[];
export function singleMailbox(value:unknown):value is string {
  if(typeof value!=='string'||value.length>254)return false;
  // Accept a single mailbox. Never interpret a display name or a list from a customer field.
  const parts=value.split('@');
  if(parts.length!==2 || parts[0]!.length>64)return false;
  return /^[\p{L}\p{N}!#$%&'*+/=?^_`{|}~-]+(?:\.[\p{L}\p{N}!#$%&'*+/=?^_`{|}~-]+)*$/u.test(parts[0]!) &&
    /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?$/u.test(parts[1]!);
}
