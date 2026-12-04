/**
 * What ended a page's sign-in, named in a step's failure: every `auth.refresh` answer, every refresh
 * that never got one, and every 401, each with the session its token named. The app signs out on a refused boot refresh
 * or on any 401 to the current token (`session-restore.ts`), and the page then reads only "Sign in to continue"; the
 * stack's edge and identity logs are cut to their last lines before a long shard ends, so the browser's own record is
 * the one that survives. It records and asserts nothing: a step keeps every check it had.
 */

/** The session id an access token names (its `sid` claim), first 8 characters, or `none`. Never the token itself. */
export function tokenSession(token) {
  if (typeof token !== 'string' || token.length === 0) return 'none';
  try {
    const sid = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')).sid;
    return typeof sid === 'string' && sid.length > 0 ? sid.slice(0, 8) : 'unnamed';
  } catch {
    return 'unreadable';
  }
}

/** The typed code a refusal body carries, as the app reads it (`shared/api.ts`), or `-`. */
export function refusalCode(body) {
  const error = typeof body?.error === 'object' && body.error !== null ? body.error : undefined;
  const code =
    error?.data?.intafacedCode ?? body?.intafacedCode ?? error?.data?.cause?.code ?? error?.data?.code ?? body?.code ?? undefined;
  return typeof code === 'string' && code.length > 0 ? code : '-';
}

/** The access token a refresh answer carries, found wherever the envelope nests it, or undefined. */
function answeredToken(text) {
  return /"accessToken"\s*:\s*"([^"]+)"/.exec(text)?.[1];
}

/**
 * One line for one answer worth keeping, or null: `+<ms> <page path> <request path> <status> <code> sent:<sid> got:<sid>
 * id:<request id>`. `sent` is the session of the token the request carried; `got`, on a refresh, the session it answered.
 */
export function traceLine({ at, page, path, status, authorization, text, requestId }) {
  const refresh = path.endsWith('/auth.refresh');
  if (!refresh && status !== 401) return null;
  let body;
  try {
    body = JSON.parse(text ?? '');
  } catch {
    body = undefined;
  }
  const sent = tokenSession(authorization?.replace(/^Bearer\s+/i, ''));
  const got = refresh && status === 200 ? ` got:${tokenSession(answeredToken(text ?? ''))}` : '';
  return `+${at}ms ${page} ${path} ${status} ${status === 200 ? '-' : refusalCode(body)} sent:${sent}${got} id:${requestId ?? '-'}`;
}

/** Starts recording on `page`; `read()` gives the lines so far, `stop()` stops listening. */
export function traceSession(page) {
  const started = Date.now();
  const lines = [];
  const pending = new Set();
  const on = () => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return page.url();
    }
  };
  const answered = (response) => {
    const path = new URL(response.url()).pathname;
    const status = response.status();
    if (!path.endsWith('/auth.refresh') && status !== 401) return;
    const at = Date.now() - started;
    const where = on();
    const work = response
      .text()
      .catch(() => '')
      .then((text) => {
        const line = traceLine({
          at,
          page: where,
          path,
          status,
          authorization: response.request().headers().authorization,
          text,
          requestId: response.headers()['x-request-id'],
        });
        if (line) lines.push(line);
      });
    pending.add(work);
    void work.finally(() => pending.delete(work));
  };
  // A refresh a navigation cut off: identity may have rotated the session while the browser never stored the new cookie.
  const failed = (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/auth.refresh'))
      lines.push(`+${Date.now() - started}ms ${on()} ${path} failed (${request.failure()?.errorText ?? 'no answer'})`);
  };
  page.on('response', answered);
  page.on('requestfailed', failed);
  return {
    async read() {
      await Promise.allSettled(pending);
      return lines.length ? lines.join('\n') : 'no refresh answer and no 401';
    },
    stop() {
      page.off('response', answered);
      page.off('requestfailed', failed);
    },
  };
}
