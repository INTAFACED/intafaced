import { NextResponse, type NextRequest } from 'next/server';
import {
  configuredModules,
  firstEnabledHref,
  isModuleEnabled,
  isUndecodablePath,
  moduleForApi,
  moduleForPage,
  normalise,
} from '@/lib/modules';
import { WANTED_HEADER } from '@/lib/wanted-page';
import { contentSecurityPolicy, createNonce, hstsHeaderValue } from '@/lib/security-headers.mjs';

function publicOrigin(request: NextRequest): string {
  try {
    return new URL(process.env.ADMIN_ORIGIN ?? '').origin;
  } catch {
    return request.nextUrl.origin;
  }
}

function gate(request: NextRequest, forwarded: Headers) {
  const { pathname } = request.nextUrl;

  if (configuredModules() !== null && isUndecodablePath(pathname)) {
    return new NextResponse('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }

  const routed = normalise(pathname) ?? pathname;
  if (routed === '/api' || routed.startsWith('/api/')) {
    const id = moduleForApi(pathname);
    if (id && !isModuleEnabled(id)) {
      return NextResponse.json({ error: 'not_found' }, { status: 404, headers: { 'cache-control': 'no-store' } });
    }
    return NextResponse.next({ request: { headers: forwarded } });
  }

  const id = moduleForPage(pathname);
  if (id && !isModuleEnabled(id)) {
    const target = firstEnabledHref();
    if (target) {
      const location = new URL(target, publicOrigin(request));
      return NextResponse.redirect(location, { status: 307, headers: { 'cache-control': 'no-store' } });
    }
    return new NextResponse('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  return NextResponse.next({ request: { headers: forwarded } });
}

export function middleware(request: NextRequest) {
  const nonce = createNonce();
  const policy = contentSecurityPolicy(nonce);
  const forwarded = new Headers(request.headers);
  forwarded.set('x-nonce', nonce);
  forwarded.set(WANTED_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  forwarded.set('content-security-policy', policy);
  const response = gate(request, forwarded);
  response.headers.set('content-security-policy', policy);
  response.headers.set('cache-control', 'no-store');
  response.headers.set('strict-transport-security', hstsHeaderValue(process.env));
  return response;
}

export const config = {
  matcher: ['/((?!_next/|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)'],
};
