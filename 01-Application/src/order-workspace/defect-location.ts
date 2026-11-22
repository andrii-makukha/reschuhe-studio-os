export const defectZones = ['toe','heel','sole','quarter','seam','lining'] as const;
export const defectSides = ['left','right','both'] as const;
export type DefectZone = typeof defectZones[number];
export type DefectSide = typeof defectSides[number];

export interface DefectSelection {defectZone:DefectZone|''; defectSide:DefectSide|''}

export function isDefectZone(value:unknown):value is DefectZone {
  return defectZones.some(zone=>zone===value);
}
export function isDefectSide(value:unknown):value is DefectSide {
  return defectSides.some(side=>side===value);
}
