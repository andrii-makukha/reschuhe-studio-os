"use client";

import { useEffect, useMemo, useState } from "react";
import { CustomerRequestError, useCustomerWorkspace, type CustomerReadOperation } from "./customer-workspace-provider";

export function useCustomerQuery<T>(operation: CustomerReadOperation, input: object, delay = 0, enabled = true) {
  const { request, ready, revision } = useCustomerWorkspace();
  const serialized = JSON.stringify(input);
  const body = useMemo(() => JSON.parse(serialized) as object, [serialized]);
  const key = `${operation}:${serialized}:${revision}`;
  const [result, setResult] = useState<{ key: string; data: T | null; error: CustomerRequestError["code"] | null }>({ key: "", data: null, error: null });
  useEffect(() => {
    if (!ready || !enabled) return;
    const controller = new AbortController(); let disposed = false;
    const timer = setTimeout(() => {
      void request<T>(operation, body, { signal: controller.signal }).then(data => { if (!disposed) setResult({ key, data, error: null }); }).catch(caught => { if (!disposed && caught instanceof CustomerRequestError && caught.code !== "ABORTED") setResult({ key, data: null, error: caught.code }); });
    }, delay);
    return () => { disposed = true; clearTimeout(timer); controller.abort(); };
  }, [body, delay, enabled, key, operation, ready, request]);
  return { data: result.data, error: result.error, loading: !ready || result.key !== key };
}
