import {describe,expect,it} from 'vitest';
import {pickupLetter,pickupPhase,type PickupCount} from '../../src/document-mail/pickup-notice';
import {letterHtml} from '../../src/document-mail/letter';

const to={name:'TEST Lea & Tom',address:'club@example.invalid'};
const pair=(available:number,pending:number,issued:number):PickupCount=>({unit:'pair',available,pending,issued,total:available+pending+issued});
describe('pickup invitation quantities',()=>{
  it.each(['de','ru'] as const)('requires every pair and every piece to be ready in %s',locale=>{
    for(const counts of [[pair(22,8,0)],[pair(0,8,22)],[pair(0,0,30)],[pair(30,0,0),{...pair(0,1,0),unit:'piece' as const}]]){
      expect(pickupLetter(locale,to,'RS-01',counts)).toBeNull();
    }
  });
  it('distinguishes all 30 from the remaining eight and from full handover',()=>{
    expect(pickupPhase([pair(30,0,0)])).toBe('full');
    expect(pickupPhase([pair(8,0,22)])).toBe('remaining');
    expect(pickupPhase([pair(0,0,30)])).toBe('collected');
    const ru=pickupLetter('ru',to,'RS-01',[pair(8,0,22)])!;
    expect(ru.text).toContain('можно забрать 8 пар');expect(ru.text).toContain('уже забрали 22 пары');
    expect(ru.text).not.toContain('30');expect(letterHtml('ru',ru)).toContain('Lea &amp; Tom');
    const de=pickupLetter('de',to,'RS-01',[pair(30,0,0)])!;
    expect(de.text).toContain('jetzt 30 Paare');expect(letterHtml('de',de)).not.toContain('.pdf');
  });
  it('keeps shoes and individually counted pieces distinct and uses the accusative in Russian',()=>{
    const ru=pickupLetter('ru',to,'RS-01',[pair(1,0,0),{...pair(3,0,0),unit:'piece'}])!;
    expect(ru.text).toContain('забрать 1 пару и 3 изделия');
  });
});
