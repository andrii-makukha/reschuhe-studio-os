import type { NextConfig } from 'next';
import { securityHeaders } from './src/security/security-policy';
const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingExcludes: { '/*': ['.env*', '.test-work/**/*', 'tests/**/*'] },
  outputFileTracingIncludes: {
    '/api/document-mail': ['./.native/studio-mailbox','./public/brand/reschuhe-mail-mark.png'],
    '/pdf-engine': ['./node_modules/pdfjs-dist/build/pdf.worker.min.mjs'],
    '/api/passport/upload': ['./.native/heic-preview'],
    '/api/passport/device': ['./.native/heic-preview','./.native/usb-photo'],
  },
  reactStrictMode: true,
  serverExternalPackages: ['better-sqlite3','sharp','nodemailer'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders(process.env.NODE_ENV !== 'production') }];
  },
};
export default nextConfig;
