import type {MaterialProfile} from '@/inventory/profile';
import {one,many,type Sqlite} from '../customer-workspace/customer-repository';
import {fail,keys,type Input} from '../processing/lot-request';

const columns='code,title_de titleDe,title_ru titleRu,body_de bodyDe,body_ru bodyRu,revision';
export function readProfiles(db:Sqlite){
  return many<MaterialProfile>(db,'SELECT '+columns+' FROM stock_profiles ORDER BY code');
}
export function editProfile(db:Sqlite,actor:string,commandId:string,input:Input){
  keys(input,['action','commandId','code','expectedVersion','titleDe','titleRu','bodyDe','bodyRu']);
  const {code,expectedVersion}=input;
  if(typeof code!=='string'||typeof expectedVersion!=='number'||!Number.isSafeInteger(expectedVersion)||expectedVersion<0)return fail('INVALID_INPUT');
  const texts=['titleDe','titleRu','bodyDe','bodyRu'].map((key,i)=>{
    const value=input[key];
    if(typeof value!=='string'||!value.trim()||value.length>(i<2?120:2000)||/[\p{Cc}\p{Cf}]/u.test(value.trim().replaceAll('\n','')))return fail('INVALID_INPUT');
    return value.trim().normalize('NFC');
  });
  const prior=one<MaterialProfile&{editor:string}>(db,'SELECT '+columns+',editor FROM stock_profiles WHERE command_id=?',commandId);
  if(prior){
    if(prior.editor!==actor||prior.code!==code||prior.revision!==expectedVersion+1||
      [prior.titleDe,prior.titleRu,prior.bodyDe,prior.bodyRu].some((v,i)=>v!==texts[i]))return fail('CONFLICT');
  }else {
    const result=db.prepare('UPDATE stock_profiles SET title_de=?,title_ru=?,body_de=?,body_ru=?,editor=?,command_id=?,revision=revision+1 WHERE code=? AND revision=?')
      .run(...texts,actor,commandId,code,expectedVersion);
    if(result.changes!==1)return fail('CONFLICT');
  }
  return {action:'material-profile',commandId,code,version:expectedVersion+1};
}
