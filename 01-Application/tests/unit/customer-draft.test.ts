import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { accountEditor, draftCommand } from '../../src/customer-workspace/customer-draft-commands';
import { isDraftDirty, pendingCustomerCommand } from '../../src/customer-workspace/customer-draft';
import { beginCustomerCommand, completeCustomerCommand, ownsCustomerCommand, putCustomerDraft, removeCustomerDraft, replaceUnchangedCustomerDraft, updateCustomerCommand } from '../../src/customer-workspace/customer-draft-store';
import type { CustomerMutationResult } from '../../src/customer-workspace/customer-contract';

const receipt=(commandId:string):CustomerMutationResult=>{const accountId=randomUUID();return{commandId,operation:'create-private',accountId,kind:'B2C',number:'K-000001',entityType:'account',entityId:accountId,version:1,accountVersion:1,replayed:false};};
describe('actor-scoped customer draft command ownership',()=>{
  it('keeps an independent deeply frozen payload for a safe identical retry',()=>{
    const body={commandId:randomUUID(),displayName:'TEST original',address:{city:'TEST original city'}};
    const command=pendingCustomerCommand('create-private',body);body.displayName='TEST later';body.address.city='TEST later city';
    expect(command.body.displayName).toBe('TEST original');expect(command.body.address).toEqual({city:'TEST original city'});
    expect(Object.isFrozen(command)).toBe(true);expect(Object.isFrozen(command.body)).toBe(true);expect(Object.isFrozen(command.body.address)).toBe(true);
    const draft=accountEditor('B2C','/customers'),store=beginCustomerCommand(putCustomerDraft({},draft),draft,command);
    const unknown=updateCustomerCommand(store,draft.key,command,'unknown');expect(unknown[draft.key]!.command?.body).toBe(command.body);expect(ownsCustomerCommand(unknown,draft.key,command)).toBe(true);expect(isDraftDirty(unknown[draft.key]!)).toBe(true);
  });
  it('a discarded draft cannot be resurrected by a late error, success or reload',()=>{
    const draft=accountEditor('B2C','/customers'),command=draftCommand(draft),started=beginCustomerCommand(putCustomerDraft({},draft),draft,command),discarded=removeCustomerDraft(started,draft.key);
    expect(updateCustomerCommand(discarded,draft.key,command,'unknown')).toBe(discarded);
    expect(completeCustomerCommand(discarded,draft.key,receipt(String(command.body.commandId)))).toBe(discarded);
    expect(replaceUnchangedCustomerDraft(discarded,draft,{...draft,version:2})).toBe(discarded);
    expect(Object.keys(discarded)).toEqual([]);
  });
  it('an old submission or reload cannot replace a newer editor at the same logical key',()=>{
    const old=accountEditor('B2C','/customers'),current={...old,values:{...old.values,displayName:'TEST newer input'}},store=putCustomerDraft({},current),command=draftCommand(old);
    expect(beginCustomerCommand(store,old,command)).toBe(store);expect(replaceUnchangedCustomerDraft(store,old,{...old,version:2})).toBe(store);expect(store[old.key]!.values).toMatchObject({displayName:'TEST newer input'});
  });
  it('only the matching operation and command receipt may clear a pending draft',()=>{
    const draft=accountEditor('B2C','/customers'),command=draftCommand(draft),store=beginCustomerCommand(putCustomerDraft({},draft),draft,command);
    expect(completeCustomerCommand(store,draft.key,receipt(randomUUID()))).toBe(store);
    expect(completeCustomerCommand(store,draft.key,{...receipt(String(command.body.commandId)),operation:'create-organization'})).toBe(store);
    expect(updateCustomerCommand(store,draft.key,{...command,operation:'create-organization'},null)).toBe(store);
    expect(completeCustomerCommand(store,draft.key,receipt(String(command.body.commandId)))).toEqual({});
  });
  it('keeping a pending draft for navigation retains its command without inventing a new operation',()=>{
    const draft=accountEditor('B2C','/customers'),command=draftCommand({...draft,values:{...draft.values,displayName:'TEST pending'}}),store=beginCustomerCommand(putCustomerDraft({},draft),draft,command),other=accountEditor('B2B','/organizations');
    const navigated=putCustomerDraft(store,other);expect(navigated[draft.key]!.command).toBe(command);
    const unknown=updateCustomerCommand(navigated,draft.key,command,'unknown');expect(unknown[draft.key]!.command?.body).toBe(command.body);expect(unknown[other.key]).toBe(other);
  });
});
