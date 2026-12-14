const SITE = 'https://site.invalid';

/**
 * A path on this site to go to after signing in, from the ?next= parameter.
 * Anything else falls back to `fallback`. The address is read the way a browser
 * reads it, which drops tabs and line breaks and takes `\` for `/`: `/⇥/host`
 * leads to another site just as `//host` does.
 */
export function safeReturnPath(value: string | string[] | undefined, fallback: string): string {
  if (typeof value !== 'string' || !value.startsWith('/') || /[\p{Cc}\\]/u.test(value)) return fallback;
  try {
    const url = new URL(value, SITE);
    // `/.//host` stays here, but its path alone is `//host`
    return url.origin === SITE && !url.pathname.startsWith('//') ? value : fallback;
  } catch {
    return fallback;
  }
}
