import type { TranslationKey } from "@/localization/dictionaries/german";

export type WorkspaceId = "inventory" | "overview" | "shifts" | "customers" | "organizations" | "orders" | "processing" | "documents" | "invoices" | "communication" | "finance" | "reports" | "settings";
export type WorkspaceAvailability = "available" | "demo" | "planned";
export type WorkspaceDefinition = Readonly<{
  id: WorkspaceId;
  path: string;
  titleKey: TranslationKey;
  groupKey: TranslationKey;
  availability: WorkspaceAvailability;
}>;

/** Availability describes implementation; it does not grant employee permissions. */
export const workspaceDefinitions: readonly WorkspaceDefinition[] = Object.freeze(([
  { id: "overview", path: "/operations", titleKey: "navOverview", groupKey: "groupAnalysis", availability: "available" },
  { id: "shifts", path: "/shifts", titleKey: "shTitle", groupKey: "groupOperations", availability: "available" },
  { id: "orders", path: "/orders", titleKey: "navOrders", groupKey: "groupOperations", availability: "available" },
  { id: "processing", path: "/processing", titleKey: "navProcessing", groupKey: "groupOperations", availability: "available" },
  { id: "inventory", path:"/inventory",titleKey:"navInventory",groupKey:"groupResources",availability:"available" },
  { id: "customers", path: "/customers", titleKey: "navCustomers", groupKey: "groupCustomers", availability: "available" },
  { id: "organizations", path: "/organizations", titleKey: "navOrganizations", groupKey: "groupCustomers", availability: "available" },
  { id: "documents", path: "/documents", titleKey: "navDocuments", groupKey: "groupAdministration", availability: "planned" },
  { id: "invoices", path: "/invoices", titleKey: "navInvoices", groupKey: "groupAdministration", availability: "available" },
  { id: "communication", path: "/communication", titleKey: "navCommunication", groupKey: "groupAdministration", availability: "available" },
  { id: "finance", path: "/finance", titleKey: "navFinance", groupKey: "groupAdministration", availability: "available" },
  { id: "reports", path: "/reports", titleKey: "navReports", groupKey: "groupAnalysis", availability: "available" },
  { id: "settings", path: "/settings", titleKey: "navSettings", groupKey: "groupAdministration", availability: "available" },
] satisfies WorkspaceDefinition[]).map((definition) => Object.freeze(definition)));

export function findWorkspace(id: string): WorkspaceDefinition | undefined {
  return workspaceDefinitions.find((definition) => definition.id === id);
}

export function findWorkspaceByPath(pathname: string): WorkspaceDefinition | undefined {
  const segment = pathname.split("/")[1];
  return workspaceDefinitions.find((definition) => definition.path === `/${segment}`);
}
