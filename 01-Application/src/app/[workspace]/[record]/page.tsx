import { notFound } from "next/navigation";
import { customerById, orderById } from "@/workspaces/demo-source";
import { WorkspaceScreen } from "@/workspaces/workspace-screen";
import { findWorkspaceByPath } from "@/workspaces/workspace-model";

export default async function RecordPage({ params }: { params: Promise<{ workspace: string; record: string }> }) {
  const { workspace, record } = await params;
  const definition = findWorkspaceByPath(`/${workspace}`);
  if (!definition) notFound();
  const customer = customerById(record);
  const validCustomer = (definition.id === "customers" && customer?.type === "b2c") || (definition.id === "organizations" && customer?.type === "b2b");
  if (!validCustomer && !(definition.id === "orders" && orderById(record))) notFound();
  return <WorkspaceScreen workspaceId={definition.id} recordId={record} />;
}
