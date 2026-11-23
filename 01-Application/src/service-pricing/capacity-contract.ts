export interface CapacityRow {
 itemId:string; requested:string; earliest:string|null; needed:number|null; availableUnits:number; quantity:number;
}
export interface CapacitySettings {
 workers:{id:string;name:string}[];
 services:{id:string;nameDe:string;nameRu:string;unit:'pair'|'piece';minutes:number|null}[];
 windows:{id:string;name:string;starts:number;ends:number;reserved:number;closed:number}[];
}
export type CapacityChange=
 | {action:'norm';serviceId:string;unit:'pair'|'piece';minutes:number;previous:number|null}
 | {action:'window';id:string;workerId:string;start:string;end:string}
 | {action:'close';id:string};
