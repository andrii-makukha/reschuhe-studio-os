"use client";
import { useEffect, useMemo, useState } from 'react';
import { OrderRequestError, useOrderWorkspace, type OrderReadOperation } from './order-workspace-provider';
export function useOrderQuery<T>(operation: OrderReadOperation, input: object, delay = 0, enabled = true, relatedRevision = 0) {
 const { request, ready, revision } = useOrderWorkspace(); const serialized = JSON.stringify(input);
 const body = useMemo(() => JSON.parse(serialized) as object, [serialized]); const key = `${operation}:${serialized}:${revision}:${relatedRevision}`;
 const [result, setResult] = useState<{ key: string; data: T | null; error: OrderRequestError['code'] | null }>({ key: '', data: null, error: null });
 useEffect(() => { if (!ready || !enabled) return; const controller = new AbortController(); let disposed = false; const timer = setTimeout(() => { void request<T>(operation, body, { signal: controller.signal }).then(data => { if (!disposed) setResult({ key, data, error: null }); }).catch(caught => { if (!disposed && caught instanceof OrderRequestError && caught.code !== 'ABORTED') setResult({ key, data: null, error: caught.code }); }); }, delay); return () => { disposed = true; clearTimeout(timer); controller.abort(); }; }, [body, delay, enabled, key, operation, ready, request]);
 return { data: ready && enabled && result.key === key ? result.data : null, error: ready && result.key === key ? result.error : null, loading: enabled && (!ready || result.key !== key) };
}
