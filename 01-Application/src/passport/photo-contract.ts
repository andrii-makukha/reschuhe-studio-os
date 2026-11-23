export const photoStages = ['before','defect','after'] as const;
export const photoAngles = ['overall','side','sole','detail'] as const;
export type PhotoStage = typeof photoStages[number];
export type PhotoAngle = typeof photoAngles[number];
// The image wildcard lets the iOS library offer its current representation. The server validates the actual bytes.
export const PHOTO_ACCEPT = 'image/*,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';
export const PHOTO_MAX_BYTES = 20 * 1024 * 1024;
export const PHOTO_PAGE_SIZE = 12;
export interface VisitPhoto {
  id:string; stage:PhotoStage; angle:PhotoAngle; caption:string; at:number; author:string;
  width:number; height:number; replaces:string|null; reason:string;
}
export interface VisitGallery {
  photoReviewDate:string|null;
  photos:VisitPhoto[]; more:boolean; offset:number; total:number;
  services:{nameDe:string;nameRu:string}[]; workers:string[];
  quality:'qc-pass'|'qc-return'|'qc-submit'|null; claims:string[];
}
