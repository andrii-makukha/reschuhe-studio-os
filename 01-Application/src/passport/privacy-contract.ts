import type { PhotoStage, PhotoAngle } from './photo-contract';

export type PrivacyDecision = 'defer' | 'approve' | 'retain';
export interface PhotoRequestRecord {
  id:string; visitId:string; orderNumber:string; assetNumber:string; actor:string; createdAt:number;
  photos:{id:string;stage:PhotoStage;angle:PhotoAngle;caption:string}[];
  claims:string[];
  decisions:{action:PrivacyDecision;version:number;reason:string;actor:string;at:number}[];
}
