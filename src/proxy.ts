import { type NextRequest, NextResponse } from 'next/server';
import { contentSecurityPolicy } from '@/lib/security-headers';

// Gives each page its Content-Security-Policy, with a nonce of its own. Next.js
// reads the nonce from the request's header and puts it on the scripts it
// writes, which works because every page renders at request time (layout.tsx).
// Nothing else belongs here: sessions are checked by the pages and actions.
export function proxy(request: NextRequest) {
  const policy = contentSecurityPolicy({
    nonce: Buffer.from(crypto.randomUUID()).toString('base64'),
    development: process.env.NODE_ENV === 'development',
    https: process.env.APP_URL?.startsWith('https://') ?? false,
    commonsPhotos: request.nextUrl.pathname === '/design',
  });

  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

// Every page, prefetched ones included: a browser may show one it prerendered.
// Not the files nor the API, which run no script.
export const config = {
  matcher: ['/((?!api/|_next/static/|_next/image|uploads/|map/|icons/|logo/|sw\\.js$|favicon\\.ico$).*)'],
};
