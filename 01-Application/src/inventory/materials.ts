export const scarpaVapor = [
  ['A', 'Energy · Entfetter', 'Energy · обезжириватель'],
  ['B', 'Bleichmittel', 'Отбеливатель'],
  ['C', 'Mildreiniger', 'Мягкий очиститель'],
  ['D', 'Trockenreiniger', 'Сухой очиститель'],
  ['H', 'Wachsentferner', 'Удалитель воска'],
  ['I', 'Farbauffrischer für helles Veloursleder', 'Восстановитель для светлой замши'],
  ['J', 'Farbauffrischer für dunkles Veloursleder', 'Восстановитель для тёмной замши'],
  ['K', 'Farbauffrischer für Textilien', 'Восстановитель для ткани'],
] as const;

export interface Material {
  id: string;
  name: string;
  productCode:string|null;
  bottleMl: number;
  received: number;
  used: number;
  balance: number;
  version: number;
}
export type MaterialCommand =
  | {action:'material-create'; commandId:string; name:string; bottleMl:number; productCode:string|null}
  | {action:'material-receive'; commandId:string; materialId:string; expectedVersion:number; bottles:number; cents:number}
  | {action:'material-use'; commandId:string; materialId:string; expectedVersion:number; amount:number; lotId:string; assignmentVersion:number};

// Amounts in the ledger are hundredths of one ml; prices are euro cents.
export function hundredths(text:string) {
  const parts=/^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  return parts ? Number(parts[1])*100+Number((parts[2]??'').padEnd(2,'0')) : NaN;
}

export interface StockEntry {
  at:number; delta:number; bottles:number|null; cents:number|null;
  pairs:number|null; orderNumber:string|null; actor:string;
}
