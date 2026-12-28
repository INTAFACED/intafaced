/**
 * Who is signed in? Nearly everything on a page waits for that answer, and the page asked only once its files ran. Now the question leaves with the
 * page itself: the head script (`app/boot.ts`) asks exactly as `session-restore.ts` would, in the same turn between tabs, and that file takes the
 * answer instead of asking again. Where a browser can't, or another tab is asking, the page asks by itself as before.
 */
export const REFRESH_LOCK = 'ifc-session-refresh';
export const SESSION_CHANNEL = 'ifc-session';
export const REFRESH_TIMEOUT_MS = 5_000;
const REFRESH_URL = '/api/identity/trpc/auth.refresh';
/** Files that take longer than this ask by themselves: other tabs wait for their turn meanwhile. */
const HELD_MS = 10_000;
const NAME = '__ifcAsked';

interface Asked {
  /** The app asks by itself, or has the answer already. */
  taken?: true;
  answer?: Promise<Response>;
  /** Gives the next tab its turn. */
  free?: () => void;
  /** Hears the answer as soon as it is here: whose page this is, or null for a visitor. Without an answer it hears nothing. */
  tell?: (userId: string | null) => void;
  /** Gets the question's answer while it is still on its way, for what can be asked right after it (`ahead.ts`). */
  begins?: (answer: Promise<Response>) => void;
}

/** What the head script runs. The other tabs hear the new sign-in at once, because the one they have ended with this answer. */
export const askEarly = `
    if (navigator.locks && AbortSignal.timeout) {
      var asked = (window.${NAME} = {});
      navigator.locks
        .request('${REFRESH_LOCK}', function () {
          if (asked.taken) return;
          return new Promise(function (free) {
            asked.free = free;
            setTimeout(function () {
              asked.taken = true;
              free();
            }, ${HELD_MS});
            asked.answer = fetch('${REFRESH_URL}', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              credentials: 'include',
              signal: AbortSignal.timeout(${REFRESH_TIMEOUT_MS}),
              body: '{}',
            });
            if (asked.begins) asked.begins(asked.answer);
            asked.answer
              .then(function (answer) {
                if (asked.tell && (answer.status === 401 || answer.status === 403)) asked.tell(null);
                return answer.ok && answer.clone().json();
              })
              .then(function (body) {
                if (!body) return;
                var tabs = new BroadcastChannel('${SESSION_CHANNEL}');
                tabs.postMessage({ type: 'session', session: body.result.data });
                tabs.close();
                if (asked.tell) asked.tell(body.result.data.userId);
              })
              .catch(function () {});
          });
        })
        .catch(function () {});
    }`;

/** The answer to the question the head script asked, once. Null: it didn't ask, or its turn hadn't come, and it won't ask any more. */
export function takeEarlyAnswer(): { readonly answer: Promise<Response>; free(): void } | null {
  const page = globalThis as { [NAME]?: Asked };
  const asked = page[NAME];
  if (!asked || asked.taken) return null;
  asked.taken = true;
  delete page[NAME];
  const { answer, free } = asked;
  return answer && free ? { answer, free } : null;
}
