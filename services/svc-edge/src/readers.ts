/** The one question that svc-trade's processes that only read may answer (services/svc-trade/src/together.ts). */
const READERS_ANSWER = '/api/v1/together';
/** They answer within a second, or leave out what isn't ready. */
const READERS_MS = 2_000;

/**
 * The readers' answer, or null when the whole service has to say it: this question isn't for them, none of them is there, or the one
 * that was asked sent it on (421). It is a read, so asking twice changes nothing.
 */
export async function fromReaders(
  readers: string | undefined,
  ask: { readonly method: string; readonly path: string; readonly search: string; readonly headers: Record<string, string> },
): Promise<Response | null> {
  if (!readers || ask.method !== 'GET' || ask.path !== READERS_ANSWER) return null;
  try {
    const response = await fetch(`${readers.replace(/\/$/, '')}${ask.path}${ask.search}`, {
      headers: ask.headers,
      redirect: 'error',
      signal: AbortSignal.timeout(READERS_MS),
    });
    if (response.status !== 421 && response.status < 500) return response;
    await response.body?.cancel();
  } catch {
    // Nobody there: the whole service answers.
  }
  return null;
}
