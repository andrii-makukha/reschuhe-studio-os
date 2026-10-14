import { describe, it, expect } from 'vitest';
import { isAllowedLocalRequest, securityHeaders } from '../../src/security/security-policy';
describe('loopback request boundary', () => {
  it('accepts loopback and matching origin', () => {
    expect(isAllowedLocalRequest('127.0.0.1:4317', null)).toBe(true);
    expect(isAllowedLocalRequest('127.0.0.1:4317', 'http://127.0.0.1:4317')).toBe(true);
  });
  it.each([['evil.example', null], ['localhost:4317', null], ['127.0.0.1:4317', 'https://evil.example'], ['127.0.0.1:4317', 'null'], ['127.0.0.1:4317', 'http://127.0.0.1:9999']])('rejects unexpected host/origin %s %s', (host, origin) => expect(isAllowedLocalRequest(host, origin)).toBe(false));
  it('blocks framing and remote connections in production policy', () => {
    const headers = Object.fromEntries(securityHeaders(false).map(({key,value})=>[key,value]));
    expect(headers['Content-Security-Policy']).toContain("connect-src 'self'");
    expect(headers['Content-Security-Policy']).not.toContain('unsafe-eval');
    expect(headers['X-Frame-Options']).toBe('DENY');
  });
});
