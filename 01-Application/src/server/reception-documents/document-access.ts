import 'server-only';
import type { AccessPermission } from '@/staff-access/access-contract';
import type { DataSettings } from '../config/data-settings';
import type { Sqlite } from '../customer-workspace/customer-repository';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { fail, uuid } from '../processing/lot-request';
import { createStaffAccess } from '../staff-access/staff-access-service';

export type DocumentContext = { settings: DataSettings; instance: string; token: string };
export function withDocumentAccess<T>(context: DocumentContext, permission: AccessPermission, write: boolean, task: (db: Sqlite, actor: string, datasetId: string) => T) {
  const {settings, instance, token} = context;
  const connection = write ? openAccessDatabase(settings) : openReadonlyAccessDatabase(settings);
  try {
    const tx = connection.sqlite.transaction(() => {
      const {employeeId} = createStaffAccess(settings, {runtimeInstanceId:instance}).authorizeInTransaction(connection.sqlite, connection.environment.datasetId, token, permission);
      return task(connection.sqlite, employeeId, connection.environment.datasetId);
    });
    return write ? tx.immediate() : tx.deferred();
  } finally { connection.close(); }
}
export function documentId(value: unknown) {
  if (typeof value !== 'string' || !uuid.test(value)) return fail('INVALID_INPUT');
  return value;
}
export function documentField(value: unknown, length: number, required=false) {
  if (typeof value !== 'string' || value.length > length || /[\p{Cc}\p{Cf}]/u.test(value) || (required && !value.trim())) return fail('INVALID_INPUT');
  return value.trim();
}
