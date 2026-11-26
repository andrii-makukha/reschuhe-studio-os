"use client";
import { useEffect, useState } from 'react';
import { useStaffAccess } from '@/staff-access/access-provider';
import { invalidateBusinessPrivacy, suspendBusinessTransport } from '@/staff-access/access-events';
import type { QueueQuery, QueuePage } from './queue-contract';

export function useQueue(query: QueueQuery, revision:number) {
  const { session, status, refresh, transportSuspended } = useStaffAccess();
  const body = JSON.stringify(query), csrf = session?.csrfToken;
  const key = JSON.stringify([session?.contextId, session?.permissions, body]);
  const permitted = !!session?.permissions.includes('processing:read');
  const [result, setResult] = useState<{ key: string; revision: number; page: QueuePage | null; error?: boolean } | null>(null);
  const [retry, setRetry] = useState(0);
  const ready = status === 'ready' && permitted && !transportSuspended;
  useEffect(() => {
    if (!ready || !csrf) return;
    const controller = new AbortController();
    let busy = false;
    async function read() {
      if (busy || document.hidden || controller.signal.aborted) return;
      busy = true;
      try {
        const res = await fetch('/api/processing/queue', { method:'POST', cache:'no-store', credentials:'same-origin',
          headers:{'Content-Type':'application/json','X-CSRF-Token':csrf!}, body, signal:controller.signal });
        const value = await res.json();
        if (controller.signal.aborted) return;
        if (value.ok === true && res.ok && Array.isArray(value.data?.lots)) setResult({key,revision,page:value.data});
        else if (['STORAGE_UNAVAILABLE','SCHEMA_INCOMPATIBLE','UNAUTHENTICATED','FORBIDDEN'].includes(value.error)) {
          invalidateBusinessPrivacy(value.error); void refresh();
        } else if (res.status === 401 || res.status === 403) {
          invalidateBusinessPrivacy(res.status === 401 ? 'UNAUTHENTICATED':'FORBIDDEN'); void refresh();
        } else setResult({key,revision,page:null,error:true});
      } catch {
        if (!controller.signal.aborted) suspendBusinessTransport();
      } finally { busy = false; }
    }
    // Refresh the existing cards in place: a poll must not reanimate the list or remove keyboard focus.
    void read();
    const tick = window.setInterval(read, 5000);
    window.addEventListener('focus', read); document.addEventListener('visibilitychange', read);
    return () => {
      controller.abort(); clearInterval(tick); window.removeEventListener('focus',read); document.removeEventListener('visibilitychange',read);
    };
  }, [body, csrf, key, ready, refresh, retry, revision]);
  return { permitted, refreshing:ready && result?.key===key && result.revision!==revision, page:ready && result?.key === key ? result.page : null,
    error:ready && result?.key === key && result.error, reload:() => setRetry(v => v+1) };
}
