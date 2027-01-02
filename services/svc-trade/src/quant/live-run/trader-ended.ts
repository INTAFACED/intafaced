/** Says that a copy is over for good. False: it wasn't heard, and is said again. */
export type TellEnded = (followId: string) => Promise<boolean>;

const HEARD_WITHIN_MS = 5_000;

/** svc-follow keeps a place for each trader somebody copies, and has only so many. Null: there is none here. */
export function followEnded(baseUrl: string, fetchFn: typeof globalThis.fetch = globalThis.fetch): TellEnded | null {
  if (baseUrl.trim() === '') return null;
  const url = `${baseUrl.trim().replace(/\/+$/, '')}/internal/follow-ended`;
  return async (followId) => {
    const answer = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ followId }),
      redirect: 'error',
      signal: AbortSignal.timeout(HEARD_WITHIN_MS),
    }).catch(() => null);
    return answer?.ok === true;
  };
}
