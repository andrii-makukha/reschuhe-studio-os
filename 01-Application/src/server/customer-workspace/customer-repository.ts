import 'server-only';
import type Database from 'better-sqlite3';
import { CUSTOMER_MAX_UNIT_DEPTH, type CustomerAccount, CustomerAddress, CustomerKind, CustomerSummary, OrganizationContact, OrganizationalUnit } from '@/customer-workspace/customer-contract';
import { CustomerError } from './customer-error';
export type Sqlite = Database.Database;
export type SqlValue = string | number | bigint | null;
export const one = <T>(db: Sqlite, sql: string, ...values: SqlValue[]) => db.prepare<SqlValue[], T>(sql).get(...values);
export const many = <T>(db: Sqlite, sql: string, ...values: SqlValue[]) => db.prepare<SqlValue[], T>(sql).all(...values);
export const run = (db: Sqlite, sql: string, ...values: SqlValue[]) => db.prepare(sql).run(...values);
export interface AccountRow {
 id: string; kind: CustomerKind; display_number: string; status: 'active' | 'archived'; version: number;
 name_search: string; name_sort: string; phone_raw: string | null; phone_search: string | null; email_raw: string | null; email_search: string | null;
 address_street: string | null; address_house_number: string | null; address_extra: string | null; address_postal_code: string | null; address_city: string | null; address_country_code: string | null;
 created_at: number; updated_at: number; created_by: string; updated_by: string;
 private_name: string | null; first_name: string | null; last_name: string | null; organization_name: string | null; legal_name: string | null; trading_name: string | null; primary_contact_id: string | null;
}
export interface ContactRow { id: string; organization_id: string; unit_id: string | null; display_name: string; first_name: string | null; last_name: string | null; role_label: string | null; phone_raw: string | null; phone_search: string | null; email_raw: string | null; email_search: string | null; name_search: string; status: 'active' | 'archived'; version: number; created_at: number; updated_at: number; created_by: string; updated_by: string }
export interface UnitRow { id: string; organization_id: string; parent_id: string | null; name: string; name_search: string; status: 'active' | 'archived'; version: number; created_at: number; updated_at: number; created_by: string; updated_by: string }
export const accountSelect = `SELECT a.*, p.display_name AS private_name, p.first_name, p.last_name,
 o.name AS organization_name, o.legal_name, o.trading_name, o.primary_contact_id
 FROM customer_accounts a LEFT JOIN private_customers p ON p.account_id=a.id LEFT JOIN organizations o ON o.account_id=a.id`;
export function accountRow(db: Sqlite, accountId: string, kind: CustomerKind): AccountRow {
 const row = one<AccountRow>(db, `${accountSelect} WHERE a.id=? AND a.kind=?`, accountId, kind);
 if (!row) throw new CustomerError('NOT_FOUND');
 return row;
}
export function accountView(row: AccountRow): CustomerAccount {
 const values: CustomerAddress = { street: row.address_street, houseNumber: row.address_house_number, addressExtra: row.address_extra, postalCode: row.address_postal_code, city: row.address_city, countryCode: row.address_country_code };
 const common = { id: row.id, number: row.display_number, displayName: (row.kind === 'B2C' ? row.private_name : row.organization_name)!, status: row.status, version: row.version, phone: row.phone_raw, email: row.email_raw, address: Object.values(values).some(value => value !== null) ? values : null, createdAt: row.created_at, updatedAt: row.updated_at, createdBy: row.created_by, updatedBy: row.updated_by };
 return row.kind === 'B2C' ? { ...common, kind: 'B2C', firstName: row.first_name, lastName: row.last_name } : { ...common, kind: 'B2B', legalName: row.legal_name, tradingName: row.trading_name, primaryContactId: row.primary_contact_id };
}
export function summary(row: AccountRow): CustomerSummary {
 const view = accountView(row);
 return { id: view.id, kind: view.kind, number: view.number, displayName: view.displayName, status: view.status, version: view.version, phone: view.phone, email: view.email, createdAt: view.createdAt, updatedAt: view.updatedAt };
}
export function contactRow(db: Sqlite, organizationId: string, id: string): ContactRow {
 const row = one<ContactRow>(db, 'SELECT * FROM organization_contacts WHERE organization_id=? AND id=?', organizationId, id);
 if (!row) throw new CustomerError('NOT_FOUND');
 return row;
}
export function unitRow(db: Sqlite, organizationId: string, id: string): UnitRow {
 const row = one<UnitRow>(db, 'SELECT * FROM organization_units WHERE organization_id=? AND id=?', organizationId, id);
 if (!row) throw new CustomerError('NOT_FOUND');
 return row;
}
function childBase(row: ContactRow | UnitRow, effectiveActive: boolean) { return { id: row.id, organizationId: row.organization_id, status: row.status, effectiveActive, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at, createdBy: row.created_by, updatedBy: row.updated_by }; }
export function contactView(row: ContactRow, account: AccountRow): OrganizationContact {
 return { ...childBase(row, row.status === 'active' && account.status === 'active'), displayName: row.display_name, firstName: row.first_name, lastName: row.last_name, roleLabel: row.role_label, phone: row.phone_raw, email: row.email_raw, unitId: row.unit_id, isPrimary: account.primary_contact_id === row.id };
}
export function unitView(db: Sqlite, row: UnitRow, account: AccountRow): OrganizationalUnit {
 let effectiveActive = row.status === 'active' && account.status === 'active';
 let current = row; const visited = new Set<string>([row.id]);
 while (current.parent_id !== null) {
  if (visited.has(current.parent_id) || visited.size >= CUSTOMER_MAX_UNIT_DEPTH) throw new CustomerError('SCHEMA_INCOMPATIBLE');
  visited.add(current.parent_id); current = unitRow(db, row.organization_id, current.parent_id);
  if (current.status !== 'active') effectiveActive = false;
 }
 return { ...childBase(row, effectiveActive), name: row.name, parentId: row.parent_id };
}
