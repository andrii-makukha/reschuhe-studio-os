"use client";

import { useEffect, useState } from "react";
import { Button, FormField, Select, TextInput } from "@/components/ui/controls";
import { useLocalization } from "@/localization/localization-provider";
import { CUSTOMER_PAGE_LIMIT, type OrganizationChildResult, type OrganizationalUnit, type OrganizationPage } from "./customer-contract";
import { customerErrorMessage } from "./customer-errors";
import { CustomerRequestError, useCustomerWorkspace } from "./customer-workspace-provider";

export function OrganizationUnitPicker({ organizationId, value, onChange, label, disabled = false, excludeId, parent = false }: { organizationId: string; value: string; onChange: (id: string) => void; label: string; disabled?: boolean; excludeId?: string; parent?: boolean }) {
  const { messages } = useLocalization();
  const { request } = useCustomerWorkspace();
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [units, setUnits] = useState<readonly OrganizationalUnit[]>([]);
  const [selected, setSelected] = useState<OrganizationalUnit | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [limitReached, setLimitReached] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<CustomerRequestError["code"] | null>(null);
  useEffect(() => {
    const controller = new AbortController(); let disposed = false;
    const timer = setTimeout(async () => {
      setLoading(true); setError(null);
      try {
        const result = await request<OrganizationPage<OrganizationalUnit>>("units", { organizationId, query, status: "active", limit: CUSTOMER_PAGE_LIMIT, offset }, { signal: controller.signal });
        if (!disposed) { setUnits(result.items); setHasMore(result.hasMore); setLimitReached(result.limitReached === true); }
      } catch (caught) { if (!disposed && caught instanceof CustomerRequestError && caught.code !== "ABORTED") setError(caught.code); }
      finally { if (!disposed) setLoading(false); }
    }, 180);
    return () => { disposed = true; clearTimeout(timer); controller.abort(); };
  }, [organizationId, query, offset, request]);
  useEffect(() => {
    if (!value) return;
    const controller = new AbortController(); let disposed = false;
    void request<OrganizationChildResult<OrganizationalUnit>>("unit", { organizationId, id: value }, { signal: controller.signal }).then(result => { if (!disposed) setSelected(result.item); }).catch(caught => { if (!disposed && caught instanceof CustomerRequestError && caught.code !== "ABORTED") setError(caught.code); });
    return () => { disposed = true; controller.abort(); };
  }, [organizationId, value, request]);
  const available = units.filter(unit => unit.id !== excludeId && unit.effectiveActive);
  const outsidePage = value && !available.some(unit => unit.id === value);
  return <div className="customer-unit-picker"><FormField label={messages.customerFindUnit}>{id => <TextInput id={id} data-testid="organization-unit-search" type="search" value={query} autoComplete="off" disabled={disabled} onChange={event => { setQuery(event.target.value); setOffset(0); }} />}</FormField><FormField label={label}>{id => <Select id={id} data-testid="organization-unit-selection" value={value} disabled={disabled} onChange={event => onChange(event.target.value)}><option value="">{parent ? messages.customerNoParentUnit : messages.customerNoUnit}</option>{outsidePage && <option value={value}>{selected?.id === value ? `${selected.name}${!selected.effectiveActive ? ` · ${messages.accessInactive}` : ""}` : messages.notSpecified}</option>}{available.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</Select>}</FormField>{(offset > 0 || hasMore || limitReached) && <div className="customer-pagination"><Button variant="ghost" disabled={disabled || loading || offset === 0} onClick={() => setOffset(previous => Math.max(0, previous - CUSTOMER_PAGE_LIMIT))}>{messages.customerPreviousPage}</Button><Button variant="ghost" disabled={disabled || loading || !hasMore} onClick={() => setOffset(previous => previous + CUSTOMER_PAGE_LIMIT)}>{messages.customerNextPage}</Button></div>}{limitReached && <p className="field-help" role="status">{messages.customerLimitReached}</p>}{error && <p className="field-error" role="alert">{customerErrorMessage(error, messages)}</p>}</div>;
}
