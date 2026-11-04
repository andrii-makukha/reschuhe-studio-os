import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { AccessPermission } from '@/staff-access/access-contract';
import { SESSION_COOKIE } from './request-guards';
import { staffAccessRuntime } from './access-runtime';
/** Every protected page crosses the DAL; layout/proxy/menu are not authorization. */
export async function requirePageAccess(permission: AccessPermission) {
  let session;
  try {
    const value = (await cookies()).get(SESSION_COOKIE)?.value;
    session = value ? staffAccessRuntime().service.getSession(value) : null;
  } catch { session = null; }
  if (!session || session.employee.mustChangePassword) redirect('/login');
  if (!session.permissions.includes(permission)) redirect('/access-denied');
  return session;
}
