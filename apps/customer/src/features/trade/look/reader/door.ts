/**
 * The only file in the app that names the real exchange, and it can only ask (held by tooling/ci/boundary-scan.mjs, rules
 * R-host and R-look). It reads public account data for an address somebody pastes, straight from their browser.
 * Orders and approvals go another way, which stays shut to the real network.
 */
const HOST = 'api.hyperliquid.xyz';
export const INFO_URL = `https://${HOST}/info`;

const ANSWER_MS = 10_000;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const LIST = /^(?:[a-z][a-z0-9]{0,9})?$/;

export type Question =
  | { readonly type: 'perpDexs' }
  | { readonly type: 'spotMeta' }
  | { readonly type: 'clearinghouseState'; readonly user: string; readonly dex: string }
  | { readonly type: 'frontendOpenOrders'; readonly user: string };

export class LookFailed extends Error {
  constructor(readonly why: 'busy' | 'away' | 'unreadable') {
    super(why);
    this.name = 'LookFailed';
  }
}

function addressOf(value: unknown): string {
  if (typeof value !== 'string' || !ADDRESS.test(value)) throw new Error('not an address');
  return value;
}

function listOf(value: unknown): string {
  if (typeof value !== 'string' || !LIST.test(value)) throw new Error("not a market list's name");
  return value;
}

/** Writes each question field by field, so nothing a caller adds can travel with it. */
export function questionBody(question: Question): string {
  switch (question.type) {
    case 'perpDexs':
      return JSON.stringify({ type: 'perpDexs' });
    case 'spotMeta':
      return JSON.stringify({ type: 'spotMeta' });
    case 'clearinghouseState':
      return JSON.stringify({ type: 'clearinghouseState', user: addressOf(question.user), dex: listOf(question.dex) });
    case 'frontendOpenOrders':
      return JSON.stringify({ type: 'frontendOpenOrders', user: addressOf(question.user), dex: 'ALL_DEXS' });
    default:
      throw new Error('the reader does not ask this');
  }
}

export async function ask(question: Question, leave: AbortSignal): Promise<unknown> {
  const body = questionBody(question);
  const waiting = new AbortController();
  const stop = () => waiting.abort();
  if (leave.aborted) stop();
  leave.addEventListener('abort', stop);
  const timer = setTimeout(stop, ANSWER_MS);
  try {
    const res = await fetch(INFO_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: waiting.signal,
    });
    if (!res.ok) throw new LookFailed(res.status === 429 ? 'busy' : 'away');
    return await res.json();
  } catch (error) {
    if (error instanceof LookFailed) throw error;
    throw new LookFailed(error instanceof SyntaxError ? 'unreadable' : 'away');
  } finally {
    clearTimeout(timer);
    leave.removeEventListener('abort', stop);
  }
}
