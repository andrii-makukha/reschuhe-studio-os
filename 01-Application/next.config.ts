import type { NextConfig } from 'next';
import { securityHeaders } from './src/security/security-policy';
const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingExcludes: { '/*': ['.env*', '.test-work/**/*', 'tests/**/*'] },
  outputFileTracingIncludes: {
    '/pdf-engine': ['./node_modules/pdfjs-dist/build/pdf.worker.min.mjs'],
    '/api/passport/upload': ['./.native/heic-preview'],
    '/api/passport/device': ['./.native/heic-preview','./.native/usb-photo'],
  },
  reactStrictMode: true,
  serverExternalPackages: ['better-sqlite3','sharp'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders(process.env.NODE_ENV !== 'production') }];
  },
};
export default nextConfig;
