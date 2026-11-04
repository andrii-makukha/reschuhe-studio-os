import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { CUSTOMER_COMMAND_REPLAY_MS, CUSTOMER_MAX_UNIT_DEPTH, CUSTOMER_MAX_OFFSET, type CustomerKind, type CustomerErrorCode, type CustomerMutationResult, type CustomerOperation, type CustomerEntityType, type CustomerEventType, type CustomerHistoryEvent, type CustomerPage, type CustomerSummary, type CustomerDuplicates, type SearchCustomersInput, type GetCustomerInput, type FindCustomerDuplicatesInput, type CreatePrivateCustomerInput, type CreateOrganizationInput, type UpdatePrivateCustomerInput, type UpdateOrganizationInput, type SetCustomerArchivedInput, type OrganizationChildrenInput, type GetOrganizationChildInput, type CreateOrganizationContactInput, type UpdateOrganizationContactInput, type SetOrganizationChildArchivedInput, type CreateOrganizationalUnitInput, type UpdateOrganizationalUnitInput, type CustomerHistoryInput } from '@/customer-workspace/customer-contract';
import type { CustomerPermission } from '@/staff-access/access-contract';
import type { DataSettings } from '../config/data-settings';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { CustomerError } from './customer-error';
import * as v from './customer-validation';
import { accountSelect, accountRow, accountView, contactRow, contactView, unitRow, unitView, summary, one, many, run, type Sqlite, type SqlValue, type AccountRow, type ContactRow, type UnitRow } from './customer-repository';

export interface CustomerWorkspaceOptions { readonly runtimeInstanceId: string; readonly now?: () => number }
type Receipt = Omit<CustomerMutationResult, 'commandId' | 'operation' | 'replayed'>;
type Changed = { receipt: Receipt; eventType: CustomerEventType; previousVersion: number | null; fields: readonly string[] };
type AccountFields = ReturnType<typeof v.privateFields> | ReturnType<typeof v.organizationFields>;
interface CommandRow { operation: string; payload_digest: string; result_json: string; completed_at: number; expires_at: number }
const fail = (code: CustomerErrorCode): never => { throw new CustomerError(code); };
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function pageResult<T>(rows: readonly T[], pagination: { limit: number; offset: number }): CustomerPage<T> {
 const more = rows.length > pagination.limit, nextAllowed = pagination.offset + pagination.limit <= CUSTOMER_MAX_OFFSET;
 return { items: rows.slice(0,pagination.limit), limit: pagination.limit, offset: pagination.offset, hasMore: more && nextAllowed, limitReached: more && !nextAllowed };
}
const commonKeys = [...v.commonFields, 'commandId', 'allowPossibleDuplicate'];
const privateKeys = [...commonKeys, 'firstName', 'lastName'];
const organizationKeys = [...commonKeys, 'legalName', 'tradingName'];
const contactKeys = ['organizationId', 'expectedAccountVersion', 'commandId', 'displayName', 'firstName', 'lastName', 'roleLabel', 'phone', 'email', 'unitId', 'isPrimary'];
const unitKeys = ['organizationId', 'expectedAccountVersion', 'commandId', 'name', 'parentId'];
const permission = (kind: CustomerKind, action: 'read' | 'create' | 'update' | 'archive'): CustomerPermission => `${kind === 'B2C' ? 'customers' : 'organizations'}:${action}`;
function mapped(error: unknown): CustomerError {
 if (error instanceof CustomerError) return error;
 if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
  const allowed = ['INVALID_INPUT','UNAUTHENTICATED','FORBIDDEN','PASSWORD_CHANGE_REQUIRED','SETUP_REQUIRED','STORAGE_UNAVAILABLE','SCHEMA_INCOMPATIBLE'];
  if (allowed.includes(error.code)) return new CustomerError(error.code as CustomerErrorCode);
 }
 return new CustomerError('STORAGE_UNAVAILABLE');
}

/** Customer reads and writes authorize inside the same SQLite transaction as the actual operation. */
export function createCustomerWorkspace(settings: DataSettings, options: CustomerWorkspaceOptions) {
 const auth = createStaffAccess(settings, options), clock = options.now ?? Date.now;
 function now() { const time = clock(); return Number.isSafeInteger(time) && time >= 0 ? time : fail('STORAGE_UNAVAILABLE'); }
 function safe<T>(action: () => T): T { try { return action(); } catch (error) { throw mapped(error); } }
 function database<T>(readonly: boolean, action: (db: Sqlite, datasetId: string) => T): T {
  const connection = readonly ? openReadonlyAccessDatabase(settings) : openAccessDatabase(settings);
  try { return action(connection.sqlite, connection.environment.datasetId); } finally { connection.close(); }
 }
 function read<T>(token: string, kind: CustomerKind, action: (db: Sqlite) => T): T {
  return safe(() => database(true, (db, datasetId) => db.transaction(() => { auth.authorizeInTransaction(db, datasetId, token, permission(kind, 'read')); return action(db); }).deferred()));
 }
 function expected(row: { version: number }, value: number) { if (row.version !== value) fail('CONFLICT'); }
 function active(row: { status: string }) { if (row.status !== 'active') fail('ARCHIVED'); }
 function bumpAccount(db: Sqlite, account: AccountRow, actorId: string, time: number): number {
  if (account.version >= Number.MAX_SAFE_INTEGER) return fail('LIMIT_REACHED');
  const changed = one<{ version: number }>(db, 'UPDATE customer_accounts SET version=version+1,updated_at=?,updated_by=? WHERE id=? AND version=? RETURNING version', time, actorId, account.id, account.version);
  return changed?.version ?? fail('CONFLICT');
 }
 function mutation(token: string, kind: CustomerKind, action: 'create' | 'update' | 'archive', operation: CustomerOperation, commandId: string, payload: unknown, perform: (db: Sqlite, actorId: string, time: number) => Changed): CustomerMutationResult {
  return safe(() => database(false, (db, datasetId) => db.transaction(() => {
   const actor = auth.authorizeInTransaction(db, datasetId, token, permission(kind, action));
   const hash = fingerprint({ operation, payload });
   const previous = one<CommandRow>(db, 'SELECT operation,payload_digest,result_json,completed_at,expires_at FROM customer_commands WHERE actor_id=? AND command_id=?', actor.employeeId, commandId);
   if (previous) {
    if (previous.operation !== operation || previous.payload_digest !== hash) return fail('CONFLICT');
    const stored = JSON.parse(previous.result_json) as CustomerMutationResult;
    const owner = accountRow(db, stored.accountId, kind);
    if (stored.kind !== owner.kind || stored.commandId !== commandId || stored.operation !== operation || stored.number !== owner.display_number
      || !Number.isSafeInteger(stored.version) || stored.version < 1 || !Number.isSafeInteger(stored.accountVersion) || stored.accountVersion < 1 || stored.accountVersion > owner.version) return fail('STORAGE_UNAVAILABLE');
    if (stored.entityType === 'account') { if (stored.entityId !== owner.id || stored.version > owner.version) return fail('STORAGE_UNAVAILABLE'); }
    else if (stored.entityType === 'contact') { if (stored.version > contactRow(db, owner.id, stored.entityId).version) return fail('STORAGE_UNAVAILABLE'); }
    else if (stored.entityType === 'unit') { if (stored.version > unitRow(db, owner.id, stored.entityId).version) return fail('STORAGE_UNAVAILABLE'); }
    else return fail('STORAGE_UNAVAILABLE');
    if (now() < previous.completed_at || now() >= previous.expires_at) return fail('COMMAND_EXPIRED');
    return { commandId, operation, accountId: owner.id, kind: owner.kind, number: owner.display_number, entityType: stored.entityType, entityId: stored.entityId, version: stored.version, accountVersion: stored.accountVersion, replayed: true };
   }
   const time = now(), changed = perform(db, actor.employeeId, time);
   const result: CustomerMutationResult = { ...changed.receipt, commandId, operation, replayed: false };
   run(db, 'INSERT INTO customer_events(id,account_id,event_type,entity_type,entity_id,actor_id,occurred_at,command_id,previous_version,version,account_version,changed_fields_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', randomUUID(), result.accountId, changed.eventType, result.entityType, result.entityId, actor.employeeId, time, commandId, changed.previousVersion, result.version, result.accountVersion, JSON.stringify(changed.fields));
   run(db, 'INSERT INTO customer_commands(actor_id,command_id,operation,payload_digest,result_json,completed_at,expires_at) VALUES(?,?,?,?,?,?,?)', actor.employeeId, commandId, operation, hash, JSON.stringify(result), time, time + CUSTOMER_COMMAND_REPLAY_MS);
   return result;
  }).immediate()));
 }
 function receipt(account: AccountRow, entityType: CustomerEntityType = 'account', entityId = account.id, entityVersion = account.version): Receipt {
  return { accountId: account.id, kind: account.kind, number: account.display_number, entityType, entityId, version: entityVersion, accountVersion: account.version };
 }
 function duplicateRows(db: Sqlite, kind: CustomerKind, name: string, phone: string | null, email: string | null, exclude: string | null): CustomerDuplicates {
  const nameKey = v.searchKey(name), phoneKey = v.phoneKey(phone), emailKey = v.emailKey(email);
  const rows = many<AccountRow>(db, `${accountSelect} WHERE a.kind=? AND (? IS NULL OR a.id<>?) AND
   (a.name_sort=? OR (? IS NOT NULL AND (a.phone_search=? OR EXISTS(SELECT 1 FROM organization_contacts c WHERE c.organization_id=a.id AND c.status='active' AND c.phone_search=?)))
    OR (? IS NOT NULL AND (a.email_search=? OR EXISTS(SELECT 1 FROM organization_contacts c WHERE c.organization_id=a.id AND c.status='active' AND c.email_search=?))))
   ORDER BY a.status='active' DESC,LENGTH(a.display_number),a.display_number,a.id LIMIT 11`, kind, exclude, exclude, nameKey, phoneKey, phoneKey, phoneKey, emailKey, emailKey, emailKey);
  return { hasMore: rows.length > 10, items: rows.slice(0,10).map(row => {
   const reasons: ('name' | 'phone' | 'email')[] = [];
   if (row.name_sort === nameKey) reasons.push('name');
   if (phoneKey && (row.phone_search === phoneKey || one(db, "SELECT id FROM organization_contacts WHERE organization_id=? AND status='active' AND phone_search=? LIMIT 1", row.id, phoneKey))) reasons.push('phone');
   if (emailKey && (row.email_search === emailKey || one(db, "SELECT id FROM organization_contacts WHERE organization_id=? AND status='active' AND email_search=? LIMIT 1", row.id, emailKey))) reasons.push('email');
   return { customer: summary(row), reasons };
  }) };
 }
 function accountValues(fields: AccountFields): SqlValue[] {
  const address = fields.address;
  return [v.searchKey([fields.displayName, 'firstName' in fields ? fields.firstName : fields.legalName, 'lastName' in fields ? fields.lastName : fields.tradingName].filter(Boolean).join(' ')), v.searchKey(fields.displayName), fields.phone, v.phoneKey(fields.phone), fields.email, v.emailKey(fields.email), address?.street ?? null, address?.houseNumber ?? null, address?.addressExtra ?? null, address?.postalCode ?? null, address?.city ?? null, address?.countryCode ?? null];
 }
 function createAccount(token: string, kind: CustomerKind, input: CreatePrivateCustomerInput | CreateOrganizationInput) {
  v.keys(input, kind === 'B2C' ? privateKeys : organizationKeys);
  const commandId = v.id(input.commandId), fields = kind === 'B2C' ? v.privateFields(input) : v.organizationFields(input), allowPossibleDuplicate = input.allowPossibleDuplicate === undefined ? false : v.bool(input.allowPossibleDuplicate);
  return mutation(token, kind, 'create', kind === 'B2C' ? 'create-private' : 'create-organization', commandId, { ...fields, allowPossibleDuplicate }, (db, actorId, time) => {
   if (!allowPossibleDuplicate && duplicateRows(db, kind, fields.displayName, fields.phone, fields.email, null).items.length) return fail('DUPLICATE_REVIEW_REQUIRED');
   const number = one<{ allocated: number }>(db, 'UPDATE customer_sequences SET next_value=next_value+1 WHERE kind=? AND next_value<9007199254740991 RETURNING next_value-1 AS allocated', kind)?.allocated ?? fail('LIMIT_REACHED');
   const accountId = randomUUID(), displayNumber = `${kind === 'B2C' ? 'K' : 'ORG'}-${String(number).padStart(6,'0')}`;
   run(db, `INSERT INTO customer_accounts(id,kind,display_number,status,version,private_customer_id,organization_id,name_search,name_sort,phone_raw,phone_search,email_raw,email_search,address_street,address_house_number,address_extra,address_postal_code,address_city,address_country_code,created_at,updated_at,created_by,updated_by)
    VALUES(?,?,?,'active',1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, accountId, kind, displayNumber, kind === 'B2C' ? accountId : null, kind === 'B2B' ? accountId : null, ...accountValues(fields), time, time, actorId, actorId);
   if ('firstName' in fields) run(db, 'INSERT INTO private_customers(account_id,display_name,first_name,last_name) VALUES(?,?,?,?)', accountId, fields.displayName, fields.firstName, fields.lastName);
   else run(db, 'INSERT INTO organizations(account_id,name,legal_name,trading_name,primary_contact_id) VALUES(?,?,?,?,NULL)', accountId, fields.displayName, fields.legalName, fields.tradingName);
   return { receipt: receipt(accountRow(db, accountId, kind)), eventType: 'created', previousVersion: null, fields: Object.keys(fields).filter(field => fields[field as keyof typeof fields] !== null) };
  });
 }
 function updateAccount(token: string, kind: CustomerKind, input: UpdatePrivateCustomerInput | UpdateOrganizationInput) {
  v.keys(input, [...(kind === 'B2C' ? privateKeys : organizationKeys), 'id', 'expectedVersion']);
  const commandId = v.id(input.commandId), accountId = v.id(input.id), expectedVersion = v.version(input.expectedVersion), patch = kind === 'B2C' ? v.privatePatch(input) : v.organizationPatch(input), allowPossibleDuplicate = input.allowPossibleDuplicate === undefined ? false : v.bool(input.allowPossibleDuplicate);
  return mutation(token, kind, 'update', kind === 'B2C' ? 'update-private' : 'update-organization', commandId, { accountId, expectedVersion, patch, allowPossibleDuplicate }, (db, actorId, time) => {
   const current = accountRow(db, accountId, kind); expected(current, expectedVersion); active(current);
   const old = accountView(current), merged = { ...old, ...patch, address: Object.hasOwn(patch,'address') ? v.applyAddressPatch(old.address,patch.address) : old.address };
   const fields = kind === 'B2C' ? v.privateFields(merged) : v.organizationFields(merged);
   const changed = Object.keys(fields).filter(field => JSON.stringify(old[field as keyof typeof old]) !== JSON.stringify(fields[field as keyof typeof fields]));
   const identityChanged = current.name_sort !== v.searchKey(fields.displayName) || current.phone_search !== v.phoneKey(fields.phone) || current.email_search !== v.emailKey(fields.email);
   if (identityChanged && !allowPossibleDuplicate && duplicateRows(db, kind, fields.displayName, fields.phone, fields.email, accountId).items.length) return fail('DUPLICATE_REVIEW_REQUIRED');
   run(db, 'UPDATE customer_accounts SET name_search=?,name_sort=?,phone_raw=?,phone_search=?,email_raw=?,email_search=?,address_street=?,address_house_number=?,address_extra=?,address_postal_code=?,address_city=?,address_country_code=? WHERE id=?', ...accountValues(fields), accountId);
   if ('firstName' in fields) run(db, 'UPDATE private_customers SET display_name=?,first_name=?,last_name=? WHERE account_id=?', fields.displayName, fields.firstName, fields.lastName, accountId);
   else run(db, 'UPDATE organizations SET name=?,legal_name=?,trading_name=? WHERE account_id=?', fields.displayName, fields.legalName, fields.tradingName, accountId);
   bumpAccount(db, current, actorId, time);
   return { receipt: receipt(accountRow(db, accountId, kind)), eventType: 'updated', previousVersion: current.version, fields: changed };
  });
 }
 function checkUnitParent(db: Sqlite, organizationId: string, targetId: string, parentId: string | null, requireActive: boolean) {
  let parent = parentId, parentDepth = 0; const visited = new Set<string>([targetId]);
  while (parent !== null) {
   if (visited.has(parent)) return fail('INVALID_RELATION');
   visited.add(parent);
   const row = one<UnitRow>(db, 'SELECT * FROM organization_units WHERE organization_id=? AND id=?', organizationId, parent);
   if (!row || (requireActive && row.status !== 'active')) return fail('INVALID_RELATION');
   parentDepth += 1;
   if (parentDepth >= CUSTOMER_MAX_UNIT_DEPTH) return fail('LIMIT_REACHED');
   parent = row.parent_id;
  }
  const depth = one<{ depth: number }>(db, `WITH RECURSIVE subtree(id,depth) AS (SELECT ?,1 UNION ALL SELECT u.id,s.depth+1 FROM organization_units u JOIN subtree s ON u.parent_id=s.id WHERE u.organization_id=? AND s.depth<=?) SELECT MAX(depth) AS depth FROM subtree`, targetId, organizationId, CUSTOMER_MAX_UNIT_DEPTH)?.depth ?? 1;
  if (parentDepth + depth > CUSTOMER_MAX_UNIT_DEPTH) return fail('LIMIT_REACHED');
 }
 function checkContactUnit(db: Sqlite, account: AccountRow, unitId: string | null, previousUnitId: string | null) {
  if (unitId === null || unitId === previousUnitId) return;
  const row = one<UnitRow>(db, 'SELECT * FROM organization_units WHERE organization_id=? AND id=?', account.id, unitId);
  if (!row || !unitView(db, row, account).effectiveActive) fail('INVALID_RELATION');
 }
 function childReceipt(db: Sqlite, organizationId: string, entityType: 'contact' | 'unit', entityId: string, entityVersion: number) { return receipt(accountRow(db, organizationId, 'B2B'), entityType, entityId, entityVersion); }
 function createContact(token: string, input: CreateOrganizationContactInput) {
  v.keys(input, contactKeys);
  const commandId = v.id(input.commandId), organizationId = v.id(input.organizationId), expectedAccountVersion = v.version(input.expectedAccountVersion), fields = v.contactFields(input);
  return mutation(token, 'B2B', 'create', 'create-contact', commandId, { organizationId, expectedAccountVersion, ...fields }, (db, actorId, time) => {
   const account = accountRow(db, organizationId, 'B2B'); expected(account, expectedAccountVersion); active(account); checkContactUnit(db, account, fields.unitId, null);
   const contactId = randomUUID();
   run(db, `INSERT INTO organization_contacts(id,organization_id,unit_id,display_name,first_name,last_name,role_label,phone_raw,phone_search,email_raw,email_search,name_search,status,version,created_at,updated_at,created_by,updated_by)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'active',1,?,?,?,?)`, contactId, organizationId, fields.unitId, fields.displayName, fields.firstName, fields.lastName, fields.roleLabel, fields.phone, v.phoneKey(fields.phone), fields.email, v.emailKey(fields.email), v.searchKey([fields.displayName,fields.firstName,fields.lastName].filter(Boolean).join(' ')), time, time, actorId, actorId);
   if (fields.isPrimary) run(db, 'UPDATE organizations SET primary_contact_id=? WHERE account_id=?', contactId, organizationId);
   bumpAccount(db, account, actorId, time);
   return { receipt: childReceipt(db, organizationId, 'contact', contactId, 1), eventType: 'created', previousVersion: null, fields: Object.keys(fields).filter(field => fields[field as keyof typeof fields] !== null) };
  });
 }
 function updateContact(token: string, input: UpdateOrganizationContactInput) {
  v.keys(input, [...contactKeys,'id','expectedVersion']);
  const commandId = v.id(input.commandId), organizationId = v.id(input.organizationId), contactId = v.id(input.id), expectedAccountVersion = v.version(input.expectedAccountVersion), expectedVersion = v.version(input.expectedVersion), patch = v.contactPatch(input);
  return mutation(token, 'B2B', 'update', 'update-contact', commandId, { organizationId, contactId, expectedAccountVersion, expectedVersion, patch }, (db, actorId, time) => {
   const account = accountRow(db, organizationId, 'B2B'); expected(account, expectedAccountVersion); active(account);
   const current = contactRow(db, organizationId, contactId); expected(current, expectedVersion); active(current);
   const fields = v.contactFields({ ...contactView(current,account), ...patch });
   checkContactUnit(db, account, fields.unitId, current.unit_id);
   if (current.version >= Number.MAX_SAFE_INTEGER) return fail('LIMIT_REACHED');
   const old = contactView(current, account), changed = Object.keys(fields).filter(field => old[field as keyof typeof old] !== fields[field as keyof typeof fields]);
   const result = run(db, `UPDATE organization_contacts SET display_name=?,first_name=?,last_name=?,role_label=?,phone_raw=?,phone_search=?,email_raw=?,email_search=?,name_search=?,unit_id=?,version=version+1,updated_at=?,updated_by=? WHERE organization_id=? AND id=? AND version=?`, fields.displayName, fields.firstName, fields.lastName, fields.roleLabel, fields.phone, v.phoneKey(fields.phone), fields.email, v.emailKey(fields.email), v.searchKey([fields.displayName,fields.firstName,fields.lastName].filter(Boolean).join(' ')), fields.unitId, time, actorId, organizationId, contactId, expectedVersion);
   if (result.changes !== 1) return fail('CONFLICT');
   if (fields.isPrimary) run(db, 'UPDATE organizations SET primary_contact_id=? WHERE account_id=?', contactId, organizationId);
   else if (account.primary_contact_id === contactId) run(db, 'UPDATE organizations SET primary_contact_id=NULL WHERE account_id=?', organizationId);
   bumpAccount(db, account, actorId, time);
   return { receipt: childReceipt(db, organizationId, 'contact', contactId, current.version + 1), eventType: 'updated', previousVersion: current.version, fields: changed };
  });
 }
 function createUnit(token: string, input: CreateOrganizationalUnitInput) {
  v.keys(input, unitKeys);
  const commandId = v.id(input.commandId), organizationId = v.id(input.organizationId), expectedAccountVersion = v.version(input.expectedAccountVersion), name = v.text(input.name, 200, true)!, parentId = v.optionalId(input.parentId);
  return mutation(token, 'B2B', 'create', 'create-unit', commandId, { organizationId, expectedAccountVersion, name, parentId }, (db, actorId, time) => {
   const account = accountRow(db, organizationId, 'B2B'); expected(account, expectedAccountVersion); active(account);
   const unitId = randomUUID(); checkUnitParent(db, organizationId, unitId, parentId, true);
   run(db, "INSERT INTO organization_units(id,organization_id,parent_id,name,name_search,status,version,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,?,?,'active',1,?,?,?,?)", unitId, organizationId, parentId, name, v.searchKey(name), time, time, actorId, actorId);
   bumpAccount(db, account, actorId, time);
   return { receipt: childReceipt(db, organizationId, 'unit', unitId, 1), eventType: 'created', previousVersion: null, fields: ['name',...(parentId ? ['parentId'] : [])] };
  });
 }
 function updateUnit(token: string, input: UpdateOrganizationalUnitInput) {
  v.keys(input, [...unitKeys,'id','expectedVersion']);
  const commandId = v.id(input.commandId), organizationId = v.id(input.organizationId), unitId = v.id(input.id), expectedAccountVersion = v.version(input.expectedAccountVersion), expectedVersion = v.version(input.expectedVersion), patch = v.unitPatch(input);
  return mutation(token, 'B2B', 'update', 'update-unit', commandId, { organizationId, unitId, expectedAccountVersion, expectedVersion, patch }, (db, actorId, time) => {
   const account = accountRow(db, organizationId, 'B2B'); expected(account,expectedAccountVersion); active(account);
   const current = unitRow(db,organizationId,unitId); expected(current,expectedVersion); active(current);
   const name = Object.hasOwn(patch,'name') ? v.text(patch.name,200,true)! : current.name;
   const parentId = Object.hasOwn(patch,'parentId') ? v.optionalId(patch.parentId) : current.parent_id;
   if (current.version >= Number.MAX_SAFE_INTEGER) return fail('LIMIT_REACHED');
   checkUnitParent(db,organizationId,unitId,parentId,parentId!==current.parent_id);
   const changed = [...(current.name!==name?['name']:[]),...(current.parent_id!==parentId?['parentId']:[])];
   if (run(db,'UPDATE organization_units SET name=?,name_search=?,parent_id=?,version=version+1,updated_at=?,updated_by=? WHERE organization_id=? AND id=? AND version=?', name,v.searchKey(name),parentId,time,actorId,organizationId,unitId,expectedVersion).changes!==1) return fail('CONFLICT');
   bumpAccount(db,account,actorId,time);
   return { receipt:childReceipt(db,organizationId,'unit',unitId,current.version+1),eventType:'updated',previousVersion:current.version,fields:changed };
  });
 }
 function setChildArchived(token:string,input:SetOrganizationChildArchivedInput,type:'contact'|'unit') {
  v.keys(input,['organizationId','expectedAccountVersion','commandId','id','expectedVersion','archived']);
  const commandId=v.id(input.commandId),organizationId=v.id(input.organizationId),childId=v.id(input.id),expectedAccountVersion=v.version(input.expectedAccountVersion),expectedVersion=v.version(input.expectedVersion),archived=v.bool(input.archived);
  return mutation(token,'B2B','archive',type==='contact'?'archive-contact':'archive-unit',commandId,{organizationId,childId,expectedAccountVersion,expectedVersion,archived},(db,actorId,time)=>{
   const account=accountRow(db,organizationId,'B2B');expected(account,expectedAccountVersion);active(account);
   const current=type==='contact'?contactRow(db,organizationId,childId):unitRow(db,organizationId,childId);expected(current,expectedVersion);
   if(current.status===(archived?'archived':'active'))return fail('CONFLICT');
   if(current.version>=Number.MAX_SAFE_INTEGER)return fail('LIMIT_REACHED');
   if(type==='unit'&&!archived)checkUnitParent(db,organizationId,childId,(current as UnitRow).parent_id,true);
   const clearingPrimary=type==='contact'&&archived&&account.primary_contact_id===childId;
   if(clearingPrimary)run(db,'UPDATE organizations SET primary_contact_id=NULL WHERE account_id=?',organizationId);
   const table=type==='contact'?'organization_contacts':'organization_units';
   if(run(db,`UPDATE ${table} SET status=?,version=version+1,updated_at=?,updated_by=? WHERE organization_id=? AND id=? AND version=?`,archived?'archived':'active',time,actorId,organizationId,childId,expectedVersion).changes!==1)return fail('CONFLICT');
   bumpAccount(db,account,actorId,time);
   return {receipt:childReceipt(db,organizationId,type,childId,current.version+1),eventType:archived?'archived':'restored',previousVersion:current.version,fields:['status',...(clearingPrimary?['primaryContactId']:[])]};
  });
 }
 function childrenInput(input:OrganizationChildrenInput) {
  v.keys(input,['organizationId','query','status','limit','offset']);
  const query=v.text(input.query,160)??'';
  return {organizationId:v.id(input.organizationId),query:v.searchKey(query),emailQuery:v.emailKey(query),phoneQuery:(v.phoneKey(query)?.length??0)>=3?v.phoneKey(query):null,status:v.status(input.status),...v.page(input)};
 }

 return {
  searchCustomers:(token:string,input:SearchCustomersInput):CustomerPage<CustomerSummary>=>{
   v.keys(input,['kind','query','status','sort','limit','offset']);
   const kind=v.kind(input.kind),query=v.text(input.query,160)??'',key=v.searchKey(query),emailKey=v.emailKey(query),phoneKey=(v.phoneKey(query)?.length??0)>=3?v.phoneKey(query):null,state=v.status(input.status),pagination=v.page(input),sort=v.sort(input.sort);
   const orders={'number-asc':'LENGTH(a.display_number),a.display_number,a.id','number-desc':'LENGTH(a.display_number) DESC,a.display_number DESC,a.id','name-asc':'a.name_sort,a.id','updated-desc':'a.updated_at DESC,a.id'} as const;
   return read(token,kind,db=>{
    const rows=many<AccountRow>(db,`${accountSelect} WHERE a.kind=? AND (?='all' OR a.status=?) AND (?='' OR instr(a.name_search,?)>0 OR instr(lower(a.display_number),?)>0 OR (? IS NOT NULL AND instr(a.phone_search,?)>0) OR instr(a.email_search,?)>0 OR EXISTS(SELECT 1 FROM organization_contacts c WHERE c.organization_id=a.id AND c.status='active' AND (instr(c.name_search,?)>0 OR (? IS NOT NULL AND instr(c.phone_search,?)>0) OR instr(c.email_search,?)>0))) ORDER BY ${orders[sort]} LIMIT ? OFFSET ?`,kind,state,state,key,key,key,phoneKey,phoneKey,emailKey,key,phoneKey,phoneKey,emailKey,pagination.limit+1,pagination.offset);
    return pageResult(rows.map(summary),pagination);
   });
  },
  getCustomer:(token:string,input:GetCustomerInput)=>{v.keys(input,['kind','id']);const kind=v.kind(input.kind),id=v.id(input.id);return read(token,kind,db=>accountView(accountRow(db,id,kind)));},
  findDuplicates:(token:string,input:FindCustomerDuplicatesInput)=>{
   v.keys(input,['kind','displayName','phone','email','excludeAccountId']);
   const kind=v.kind(input.kind),name=v.text(input.displayName,200,true)!,phone=v.phone(input.phone),email=v.email(input.email),exclude=v.optionalId(input.excludeAccountId);
   return read(token,kind,db=>duplicateRows(db,kind,name,phone,email,exclude));
  },
  createPrivateCustomer:(token:string,input:CreatePrivateCustomerInput)=>safe(()=>createAccount(token,'B2C',input)),
  createOrganization:(token:string,input:CreateOrganizationInput)=>safe(()=>createAccount(token,'B2B',input)),
  updatePrivateCustomer:(token:string,input:UpdatePrivateCustomerInput)=>safe(()=>updateAccount(token,'B2C',input)),
  updateOrganization:(token:string,input:UpdateOrganizationInput)=>safe(()=>updateAccount(token,'B2B',input)),
  setCustomerArchived:(token:string,input:SetCustomerArchivedInput)=>safe(()=>{
   v.keys(input,['commandId','kind','id','archived','expectedVersion']);
   const kind=v.kind(input.kind),id=v.id(input.id),expectedVersion=v.version(input.expectedVersion),archived=v.bool(input.archived),commandId=v.id(input.commandId);
   return mutation(token,kind,'archive','archive-account',commandId,{kind,id,expectedVersion,archived},(db,actorId,time)=>{
    const account=accountRow(db,id,kind);expected(account,expectedVersion);
    if(account.status===(archived?'archived':'active'))return fail('CONFLICT');
    run(db,'UPDATE customer_accounts SET status=? WHERE id=?',archived?'archived':'active',id);bumpAccount(db,account,actorId,time);
    return {receipt:receipt(accountRow(db,id,kind)),eventType:archived?'archived':'restored',previousVersion:account.version,fields:['status']};
   });
  }),
  listContacts:(token:string,input:OrganizationChildrenInput)=>{
   const q=childrenInput(input);return read(token,'B2B',db=>{
    const account=accountRow(db,q.organizationId,'B2B');
    const rows=many<ContactRow>(db,`SELECT * FROM organization_contacts WHERE organization_id=? AND (?='all' OR status=?) AND (?='' OR instr(name_search,?)>0 OR (? IS NOT NULL AND instr(phone_search,?)>0) OR instr(email_search,?)>0) ORDER BY name_search,id LIMIT ? OFFSET ?`,q.organizationId,q.status,q.status,q.query,q.query,q.phoneQuery,q.phoneQuery,q.emailQuery,q.limit+1,q.offset);
    return {...pageResult(rows.map(row=>contactView(row,account)),q),accountVersion:account.version};
   });
  },
  getContact:(token:string,input:GetOrganizationChildInput)=>{v.keys(input,['organizationId','id']);const organizationId=v.id(input.organizationId),id=v.id(input.id);return read(token,'B2B',db=>{const account=accountRow(db,organizationId,'B2B');return {item:contactView(contactRow(db,organizationId,id),account),accountVersion:account.version};});},
  createContact:(token:string,input:CreateOrganizationContactInput)=>safe(()=>createContact(token,input)),
  updateContact:(token:string,input:UpdateOrganizationContactInput)=>safe(()=>updateContact(token,input)),
  setContactArchived:(token:string,input:SetOrganizationChildArchivedInput)=>safe(()=>setChildArchived(token,input,'contact')),
  listUnits:(token:string,input:OrganizationChildrenInput)=>{
   const q=childrenInput(input);return read(token,'B2B',db=>{const account=accountRow(db,q.organizationId,'B2B');const rows=many<UnitRow>(db,`SELECT * FROM organization_units WHERE organization_id=? AND (?='all' OR status=?) AND (?='' OR instr(name_search,?)>0) ORDER BY name_search,id LIMIT ? OFFSET ?`,q.organizationId,q.status,q.status,q.query,q.query,q.limit+1,q.offset);return {...pageResult(rows.map(row=>unitView(db,row,account)),q),accountVersion:account.version};});
  },
  getUnit:(token:string,input:GetOrganizationChildInput)=>{v.keys(input,['organizationId','id']);const organizationId=v.id(input.organizationId),id=v.id(input.id);return read(token,'B2B',db=>{const account=accountRow(db,organizationId,'B2B');return {item:unitView(db,unitRow(db,organizationId,id),account),accountVersion:account.version};});},
  createUnit:(token:string,input:CreateOrganizationalUnitInput)=>safe(()=>createUnit(token,input)),
  updateUnit:(token:string,input:UpdateOrganizationalUnitInput)=>safe(()=>updateUnit(token,input)),
  setUnitArchived:(token:string,input:SetOrganizationChildArchivedInput)=>safe(()=>setChildArchived(token,input,'unit')),
  listHistory:(token:string,input:CustomerHistoryInput):CustomerPage<CustomerHistoryEvent>=>{
   v.keys(input,['kind','accountId','limit','offset']);const kind=v.kind(input.kind),accountId=v.id(input.accountId),pagination=v.page(input);
   return read(token,kind,db=>{accountRow(db,accountId,kind);const rows=many<{id:string;account_id:string;event_type:CustomerEventType;entity_type:CustomerEntityType;entity_id:string;actor_id:string;actor_name:string;occurred_at:number;previous_version:number|null;version:number;account_version:number;changed_fields_json:string}>(db,`SELECT e.*,a.display_name AS actor_name FROM customer_events e JOIN employee_accounts a ON a.id=e.actor_id WHERE e.account_id=? ORDER BY e.account_version DESC,e.occurred_at DESC,e.id DESC LIMIT ? OFFSET ?`,accountId,pagination.limit+1,pagination.offset);return pageResult(rows.map(row=>({id:row.id,accountId:row.account_id,eventType:row.event_type,entityType:row.entity_type,entityId:row.entity_id,actorId:row.actor_id,actorDisplayName:row.actor_name,occurredAt:row.occurred_at,previousVersion:row.previous_version,version:row.version,accountVersion:row.account_version,changedFields:JSON.parse(row.changed_fields_json) as string[]})),pagination);});
  },
 };
}
export type CustomerWorkspaceService=ReturnType<typeof createCustomerWorkspace>;
