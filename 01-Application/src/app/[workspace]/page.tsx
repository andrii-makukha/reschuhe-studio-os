import { requirePageAccess } from '@/server/staff-access-http/page-access';
import { notFound } from "next/navigation";
import { findWorkspaceByPath } from "@/workspaces/workspace-model";
import { WorkspaceScreen } from "@/workspaces/workspace-screen";

export default async function WorkspacePage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const definition = findWorkspaceByPath(`/${workspace}`);
  if (!definition) notFound();
  await requirePageAccess(`workspace:${definition.id}`);
  if (definition.id === 'orders') await requirePageAccess('orders:read');
  if (definition.id === 'customers') await requirePageAccess('customers:read');
  if (definition.id === 'organizations') await requirePageAccess('organizations:read');
  return <WorkspaceScreen workspaceId={definition.id} />;
}
