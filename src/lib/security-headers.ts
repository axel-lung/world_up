// The security headers of every response. The fixed ones are set by
// next.config.ts; the Content-Security-Policy changes with each page, for its
// nonce, and is set by src/proxy.ts. No import here: next.config.ts loads it.

/** Sent with every response, pages and files alike. */
export const SECURITY_HEADERS = [
  // A year of HTTPS only. Browsers ignore it over plain HTTP, so localhost is safe.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // frame-ancestors, for the browsers and scanners that don't read it
  { key: 'X-Frame-Options', value: 'DENY' },
  // Another site learns the origin, never the page nor a one-time link
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  // The map and "Je suis ici" ask for the position; the game uses nothing else
  {
    key: 'Permissions-Policy',
    value: [
      'geolocation=(self)',
      ...['accelerometer', 'camera', 'display-capture', 'gyroscope', 'magnetometer', 'microphone', 'midi', 'payment', 'usb'].map(
        (feature) => `${feature}=()`,
      ),
    ].join(', '),
  },
];

interface PolicyOptions {
  nonce: string;
  /** React's debugging and the hot reload need more than the site does. */
  development: boolean;
  /** The site is served over HTTPS: nothing on its pages loads over HTTP. */
  https: boolean;
  /** The design system's page shows sample photos from Wikimedia Commons. */
  commonsPhotos: boolean;
}

/**
 * A page's Content-Security-Policy: only the scripts Next.js writes with the
 * nonce, and those they load, run. Styles keep 'unsafe-inline', since the
 * components place and color things with style attributes.
 */
export function contentSecurityPolicy({ nonce, development, https, commonsPhotos }: PolicyOptions): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    // data: the two-factor QR code; blob: images MapLibre may decode
    `img-src 'self' data: blob:${commonsPhotos ? ' https://commons.wikimedia.org https://upload.wikimedia.org' : ''}`,
    `connect-src 'self'${development ? ' ws:' : ''}`,
    // The map's worker and the notifications' service worker
    "worker-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}
