/**
 * The address of the separate founder console for `path`, from the build's `VITE_TEAM_URL`, or undefined when it is not
 * set or is not a safe address (https, no sign-in details, no query or fragment; plain http only for a local dev server).
 */
export function teamConsoleHref(path: string, configured: string | undefined, dev = false): string | undefined {
  if (!configured) return undefined;
  try {
    const url = new URL(configured);
    const local = dev && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash)
      return undefined;
    return new URL(path.replace(/^\//, ''), `${url.href.replace(/\/$/, '')}/`).href;
  } catch {
    return undefined;
  }
}
