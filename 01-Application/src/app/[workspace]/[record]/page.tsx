import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import {uuid as invoiceIdPattern} from '@/server/processing/lot-request';
import { requirePageAccess } from '@/server/staff-access-http/page-access';
import { orderWorkspaceRuntime } from '@/server/order-workspace-http/order-runtime';
import { customerWorkspaceRuntime } from '@/server/customer-workspace-http/customer-runtime';
import { SESSION_COOKIE } from '@/server/staff-access-http/request-guards';
import { customerById, orderById } from '@/workspaces/demo-source';
import { WorkspaceScreen } from '@/workspaces/workspace-screen';
import { findWorkspaceByPath } from '@/workspaces/workspace-model';

const customerId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export default async function RecordPage({ params }: { params: Promise<{ workspace: string; record: string }> }) {
  const { workspace, record } = await params;
  const definition = findWorkspaceByPath(`/${workspace}`);
  if (!definition) notFound();
  await requirePageAccess(`workspace:${definition.id}`);
  if (definition.id === 'orders' && customerId.test(record)) {
    await requirePageAccess('orders:read');
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!token) redirect('/login');
    let code: string | null = null;
    try { orderWorkspaceRuntime().service.getOrder(token, {id:record}); }
    catch (error) { code=error && typeof error==='object' && 'code' in error && typeof error.code==='string' ? error.code : 'STORAGE_UNAVAILABLE'; }
    if (code==='NOT_FOUND' || code==='INVALID_INPUT') notFound();
    if (code==='FORBIDDEN') redirect('/access-denied');
    if (code) redirect('/login');
  } else if ((definition.id === 'customers' || definition.id === 'organizations') && customerId.test(record)) {
    const kind = definition.id === 'customers' ? 'B2C' : 'B2B';
    await requirePageAccess(kind === 'B2C' ? 'customers:read' : 'organizations:read');
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!token) redirect('/login');
    let errorCode: string | null = null;
    try {
      // Scoped existence check only; PII is fetched by the guarded POST API, never serialized in page props.
      customerWorkspaceRuntime().service.getCustomer(token, { kind, id: record });
    } catch (error) {
      errorCode = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'STORAGE_UNAVAILABLE';
    }
    if (errorCode === 'NOT_FOUND' || errorCode === 'INVALID_INPUT') notFound();
    if (errorCode === 'FORBIDDEN') redirect('/access-denied');
    if (errorCode) redirect('/login');
  } else if (definition.id === 'invoices' && (record === 'register' || invoiceIdPattern.test(record))) {
    return <WorkspaceScreen workspaceId="invoices" recordId={record}/>;
  } else {
    const customer = customerById(record);
    const validCustomer = (definition.id === 'customers' && customer?.type === 'b2c') || (definition.id === 'organizations' && customer?.type === 'b2b');
    if (!validCustomer && !(definition.id === 'orders' && orderById(record))) notFound();
  }
  return <WorkspaceScreen workspaceId={definition.id} recordId={record} />;
}
