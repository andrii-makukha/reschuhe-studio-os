"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

export type PublicSystemStatus = { readonly application: boolean; readonly database: boolean; readonly storage: boolean };
type Filters = { query: string; type: string; state: string; sort: string; selectedId: string };
const emptyFilters: Filters = { query: "", type: "all", state: "all", sort: "newest", selectedId: "" };
type Draft = { customerId: string; notes: string; quantity: string };
type WorkspaceState = {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  status: PublicSystemStatus;
  getFilters: (scope: string) => Filters;
  updateFilters: (scope: string, patch: Partial<Filters>) => void;
  customerListOrigin: "/customers" | "/organizations" | null;
  setCustomerListOrigin: (origin: "/customers" | "/organizations") => void;
  getDraft: (customerId: string) => Draft;
  updateDraft: (customerId: string, patch: Partial<Pick<Draft, "notes" | "quantity">>) => void;
};
const Context = createContext<WorkspaceState | null>(null);
/** Volatile presentation state only. No persistence, network, SQL or filesystem access. */
export function WorkspaceProvider({ status, children }: { status: PublicSystemStatus; children: ReactNode }) {
  const [enabled, setDemo] = useState(false);
  const [customerListOrigin, setCustomerListOrigin] = useState<"/customers" | "/organizations" | null>(null);
  const [filters, setFilters] = useState<Record<string, Filters>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  function setEnabled(value: boolean) {
    setDemo(value);
    if (!value) { setCustomerListOrigin(null); setFilters({}); setDrafts({}); }
  }
  return <Context.Provider value={{ enabled, setEnabled, status, customerListOrigin, setCustomerListOrigin, getFilters: scope => filters[scope] ?? emptyFilters, updateFilters: (scope, patch) => setFilters(previous => ({ ...previous, [scope]: { ...(previous[scope] ?? emptyFilters), ...patch } })), getDraft: customerId => drafts[customerId] ?? { customerId, notes: "", quantity: "1" }, updateDraft: (customerId, patch) => setDrafts(previous => ({ ...previous, [customerId]: { ...(previous[customerId] ?? { customerId, notes: "", quantity: "1" }), ...patch } })) }}>{children}</Context.Provider>;
}
export function useWorkspace() {
  const value = useContext(Context);
  if (!value) throw new Error("WorkspaceProvider is required");
  return value;
}
