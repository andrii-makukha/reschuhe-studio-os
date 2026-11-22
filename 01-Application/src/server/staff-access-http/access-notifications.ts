import 'server-only';

// The studio runs one loopback server. SQLite remains authoritative on every read and write.
const watchers = new Map<string, Set<() => void>>();
const encoder = new TextEncoder();
export function notifyAccessChanged(employeeId: string) {
  for (const notify of watchers.get(employeeId) ?? []) notify();
}

export function watchAccess(signal: AbortSignal, employeeId?: string): Response {
  let dispose = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (!employeeId || signal.aborted) {
        controller.enqueue(encoder.encode('data: recheck\n\n'));
        controller.close();
        return;
      }
      const listeners = watchers.get(employeeId) ?? new Set<() => void>();
      const notify = () => controller.enqueue(encoder.encode('data: recheck\n\n'));
      const close = () => { dispose(); controller.close(); };
      dispose = () => {
        signal.removeEventListener('abort', close);
        listeners.delete(notify);
        if (!listeners.size) watchers.delete(employeeId);
      };
      watchers.set(employeeId, listeners);
      listeners.add(notify);
      signal.addEventListener('abort', close, { once: true });
      controller.enqueue(encoder.encode(': watching\n\n'));
    },
    cancel() { dispose(); },
  });
  return new Response(stream, { headers: {
    'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store, no-transform', 'Vary': 'Cookie',
  } });
}
