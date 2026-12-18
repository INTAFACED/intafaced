/**
 * A founder signs in for real the first time a journey file needs them. A later step in the same file takes that session
 * into its own new browser context, once the console itself says it is still that founder's and has plenty of time left.
 * Anything else (another file, the other founder, a refusal, a sign-out, an old session) signs in for real again.
 * A full run signed founders in 422 times, 317 of them again in the same file, waiting for 30-second codes (run 50204300695).
 */
export const CONSOLE_COOKIE = '__Host-intafaced-admin';
/** A console session lives 15 minutes and is never renewed, so one with less than this left is not handed on. */
export const LEAST_LEFT_MS = 10 * 60_000;

export function makeFounderReuse({ now = Date.now } = {}) {
  let held = { file: null, cookies: new Map() };
  const cookiesOf = (file) => (held.file === file ? held : (held = { file, cookies: new Map() })).cookies;
  return {
    /** Whether this context now holds founder `key`'s session from an earlier step of `file`. */
    async take(context, base, { file, key, userId, timeout = 0 }) {
      const cookie = file && userId && cookiesOf(file).get(key);
      if (!cookie) return false;
      await context.addCookies([cookie]);
      try {
        const res = await context.request.get(`${base}/api/session`, { maxRedirects: 0 });
        const session = res.ok() ? await res.json() : null;
        const left = Date.parse(session?.expiresAt) - now();
        if (session?.userId === userId && session.csrf && left > Math.max(LEAST_LEFT_MS, timeout + 30_000)) return true;
      } catch {
        // Unreadable is not proof of a session: sign in for real.
      }
      cookiesOf(file).delete(key);
      await context.clearCookies({ name: CONSOLE_COOKIE });
      return false;
    },
    /** Keeps the session a real sign-in just made. */
    async keep(context, base, { file, key }) {
      const cookies = (await context.cookies(base)).filter((c) => c.name === CONSOLE_COOKIE);
      if (file && cookies.length === 1) cookiesOf(file).set(key, cookies[0]);
    },
  };
}
