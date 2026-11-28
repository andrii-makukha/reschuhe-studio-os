import type {Locale} from '@/localization/messages';
import type {PhotoAngle, PhotoStage} from '@/passport/photo-contract';

export interface CardPhoto { id:string; visitId:string; itemId:string; stage:PhotoStage; angle:PhotoAngle }
export interface CardItem {
  id:string; position:number; description:string; assetNumber:string|null; quantity:string; due:string|null;
  condition:string|null; defects:string[]; services:{name:string; quantity:number; grossCents:number; inclusion:string|null}[];
}
export interface CustomerCard {
  orderNumber:string; customerName:string; customerNumber:string; contact:string|null; acceptedAt:number;
  items:CardItem[]; grossCents:number;
}
export interface CardEdition {
  id:string; number:string; version:number; locale:Locale; issuedAt:number; photoCount:number;
}
export interface CardView {
  card:CustomerCard; photos:CardPhoto[]; photoRestricted:boolean; history:CardEdition[]; review:string;
}
export interface IssuedCard extends CustomerCard {
  template:'customer-order-card-v1'; number:string; issuedAt:number; locale:Locale; photos:CardPhoto[];
}
export const photoStageKey={before:'ppBefore',defect:'ppDefect',after:'ppAfter'} as const;
export const photoAngleKey={overall:'ppOverall',side:'ppSide',sole:'ppSole',detail:'ppDetail'} as const;
