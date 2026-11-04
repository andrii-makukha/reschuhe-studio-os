import { NextResponse, type NextRequest } from 'next/server';
import { isAllowedLocalRequest } from '@/security/security-policy';
export function proxy(request: NextRequest) {
  if (!isAllowedLocalRequest(request.headers.get('host'), request.headers.get('origin'))) {
    return new NextResponse(null, { status: 403 });
  }
  const response = NextResponse.next();
  if (!request.nextUrl.pathname.startsWith('/_next/') && !request.nextUrl.pathname.startsWith('/fonts/')) {
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    response.headers.set('Pragma', 'no-cache');
    response.headers.set('Vary', 'Cookie');
  }
  return response;
}
