import {describe,expect,it} from 'vitest';
import type {BillingDetails} from '../../src/invoice-archive/contract';
import {correctBilling} from '../../src/server/invoice-archive/correct-billing';

const original:BillingDetails={payer:'Test',address:['Musterweg 2'],netCents:2267,grossCents:2698,
  taxes:[{rateBps:1900,netCents:2267,taxCents:431,grossCents:2698}],
  lines:[{id:'shoe',nameDe:'Schuh',nameRu:'Обувь',quantity:1,rateBps:1900,netCents:1680,taxCents:319,grossCents:1999},
    {id:'protect',nameDe:'Schutz',nameRu:'Защита',quantity:2,rateBps:1900,netCents:587,taxCents:112,grossCents:699}]};
describe('invoice corrections use the issued bill and the gross line total',()=>{
  it('records multiple field changes and preserves unrelated amounts and the historical source',()=>{
    const {changes,billing}=correctBilling(original,'Test GmbH',['Musterweg 12'],'protect',499);
    expect(changes.map(c=>c.field)).toEqual(['payer','address','price']);
    expect([billing.grossCents,billing.netCents,billing.taxes[0]?.taxCents]).toEqual([2498,2099,399]);
    expect(billing.lines[1]?.quantity).toBe(2);expect(billing.lines[0]).toEqual(original.lines[0]);
    expect(original.grossCents).toBe(2698);expect(original.address[0]).toBe('Musterweg 2');
  });
  it('preserves a different tax group, accepts zero and rejects a missing line, unchanged document and overflow',()=>{
    const extra={id:'extra',nameDe:'Test',nameRu:'Test',quantity:1,rateBps:700,netCents:100,taxCents:7,grossCents:107};
    const second={rateBps:700,netCents:100,taxCents:7,grossCents:107};
    const multi={...original,grossCents:2805,netCents:2367,lines:[...original.lines,extra],taxes:[second,...original.taxes]};
    expect(correctBilling(multi,multi.payer,multi.address,'protect',0).billing.taxes[0]).toEqual(second);
    for(const [id,n] of [['unknown',100],['protect',-1],['protect',Number.MAX_SAFE_INTEGER],[null,null]] as const)
      expect(()=>correctBilling(original,original.payer,original.address,id,n)).toThrow('INVALID_INPUT');
  });
});
