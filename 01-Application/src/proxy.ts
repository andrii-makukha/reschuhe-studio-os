import { NextResponse, type NextRequest } from 'next/server';
import { isAllowedLocalRequest } from '@/security/security-policy';
export function proxy(request: NextRequest) {
  if (!isAllowedLocalRequest(request.headers.get('host'), request.headers.get('origin'))) {
    return new NextResponse(null, { status: 403 });
  }
  return NextResponse.next();
}
