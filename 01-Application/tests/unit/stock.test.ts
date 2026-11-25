import {expect,test} from 'vitest';
import {hundredths} from '../../src/inventory/materials';
import {createAccessTestRoot} from '../support/access-test-root';
import {upgradeProcessing} from '../../scripts/upgrade-processing';

test('stock upgrade preserves schema 24 data, verifies its backup and is repeatable',async()=>{
  const fixture=createAccessTestRoot({schemaVersion:24});
  try{
    expect(await upgradeProcessing(fixture.settings,'test',24)).toMatchObject({
      schemaBefore:24,schemaAfter:25,restoredBackup:true,previousRowsPreserved:true,preservedTables:68,foreignKeyViolations:0
    });
    expect(await upgradeProcessing(fixture.settings,'test',24)).toMatchObject({result:'existing',schemaAfter:25});
  }finally{fixture.cleanup();}
});
test('ml quantities and procurement prices preserve decimals without floating point rounding',()=>{
  expect(hundredths('6,25')).toBe(625);expect(hundredths('48.01')).toBe(4801);
  for(const invalid of ['-1','0.001','1e6','','1,2.3']) expect(hundredths(invalid)).toBeNaN();
});
