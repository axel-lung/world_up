import { getAuth } from '@/lib/auth';

// Better Auth's endpoints (/api/auth/sign-in/email, /api/auth/verify-email…),
// those src/lib/auth-access.ts lists.
export const GET = (request: Request) => getAuth().handler(request);

// Better Auth reads a body whole, whatever its size. The largest the site sends
// holds a Google ID token, 2 KB at most.
const MAX_BODY_BYTES = 16 * 1024;

export function POST(request: Request): Response | Promise<Response> {
  const length = request.headers.get('content-length');
  // Sent in chunks, without its length: browsers always give it
  if (length === null && request.headers.has('transfer-encoding')) return new Response(null, { status: 411 });
  if (Number(length) > MAX_BODY_BYTES) return new Response(null, { status: 413 });
  return getAuth().handler(request);
}
