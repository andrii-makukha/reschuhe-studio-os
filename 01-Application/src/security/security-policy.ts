export function securityHeaders(development: boolean) {
  const scripts = development ? "'self' 'unsafe-inline' 'unsafe-eval'" : "'self' 'unsafe-inline'";
  const connections = development ? "'self' ws://127.0.0.1:*" : "'self'";
  return [
    { key: 'Content-Security-Policy', value: `default-src 'self'; script-src ${scripts}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src ${connections}; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'no-referrer' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    { key: 'X-DNS-Prefetch-Control', value: 'off' },
  ];
}

export function isAllowedLocalRequest(host: string | null, origin: string | null): boolean {
  if (!host || !/^127\.0\.0\.1(?::[0-9]{1,5})?$/.test(host)) return false;
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' && url.host === host && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;
  } catch { return false; }
}
