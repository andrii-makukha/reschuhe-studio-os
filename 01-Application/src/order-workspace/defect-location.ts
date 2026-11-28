export const defectZones = ['toe','heel','sole','quarter','seam','lining'] as const;
export const defectSides = ['left','right','both'] as const;
export type DefectZone = typeof defectZones[number];
export type DefectSide = typeof defectSides[number];

export const defectKinds = ['soiling','scuff','scratch','crack','delamination','discoloration','priorRepair','openSeam'] as const;
export type DefectKind = typeof defectKinds[number];
export interface VisitDefect {kind:DefectKind; zone:DefectZone; side:DefectSide}
export const maxVisitDefects = 32;

export const defectKindLabel={soiling:'damageSoiling',scuff:'damageScuff',scratch:'damageScratch',crack:'damageCrack',delamination:'damageDelamination',
  discoloration:'damageDiscoloration',priorRepair:'damagePriorRepair',openSeam:'damageOpenSeam'} as const;
export const defectZoneLabel={toe:'defectToe',heel:'defectHeel',sole:'defectSole',quarter:'defectQuarter',seam:'defectSeam',lining:'defectLining'} as const;
export const defectSideLabel={left:'defectLeft',right:'defectRight',both:'defectBoth'} as const;

export function isDefectKind(value:unknown):value is DefectKind {
  return defectKinds.some(kind=>kind===value);
}

export function isDefectZone(value:unknown):value is DefectZone {
  return defectZones.some(zone=>zone===value);
}
export function isDefectSide(value:unknown):value is DefectSide {
  return defectSides.some(side=>side===value);
}

export interface DraftDefect {key:string; kind:DefectKind|''; zone:DefectZone|''; side:DefectSide|''}

export function completedDefects(rows:readonly DraftDefect[]):VisitDefect[]|null {
  const result:VisitDefect[]=[];
  for (const {kind,zone,side} of rows) {
    if (!kind || !zone || !side) return null;
    result.push({kind,zone,side});
  }
  return result;
}
