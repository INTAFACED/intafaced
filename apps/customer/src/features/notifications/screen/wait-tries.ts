import type { ApiClient, ApiResult } from '../../../shared/api';
import { takeWait, tellNotSent, type PriceAlert } from './notify-api';
import { answerWait } from './alert-calls';
import { waitTries, type WaitTry } from './wait-list';

type Answered = NonNullable<PriceAlert['wait']>;
/** The try from this browser that our service counts the order as taken by. */
export const ownTryOf = (tries: readonly WaitTry[], { answer, by }: Pick<Answered, 'answer' | 'by'>): WaitTry | null =>
  answer === 'opened' && by ? (tries.find((one) => one.by === by) ?? null) : null;

const turns = new Map<string, Promise<unknown>>();
const nothing = () => undefined;
/** One at a time for one waiting order, in every tab of this browser: what is still on its way is never given back by the next press. */
export function inWaitTurn<T>(id: string, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const name = `if.wait.${id}`;
  const { locks } = navigator;
  if (locks) return locks.request(name, signal ? { signal } : {}, run) as Promise<T>;
  const mine = (turns.get(name) ?? Promise.resolve()).then(run);
  const over = mine.then(nothing, nothing).then(() => {
    if (turns.get(name) === over) turns.delete(name);
  });
  turns.set(name, over);
  return over.then(() => mine);
}
/** Longer than any answer takes. */
const ON_ITS_WAY_MS = 60_000;
/** Only when no page is busy with this try. A browser without locks can't say that of its other tabs, so there a young one is left alone. */
export async function ifTryIsFree({ id, at }: WaitTry, run: () => Promise<void>): Promise<void> {
  const name = `if.wait.${id}`;
  const { locks } = navigator;
  if (locks) return locks.request(name, { ifAvailable: true }, (free) => (free ? run() : undefined));
  if (!turns.has(name) && (madeHere.has(id) || Date.now() - at > ON_ITS_WAY_MS)) await inWaitTurn(id, run);
}
/** Orders that this page tried to send itself. */
const madeHere = new Set<string>();

const AGAIN_MS = [3_000, 10_000, 30_000];
/** That long, or less when the browser is back on the network. */
const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    const over = () => {
      clearTimeout(timer);
      window.removeEventListener('online', over);
      resolve();
    };
    const timer = setTimeout(over, ms);
    window.addEventListener('online', over);
  });

const telling = new Set<string>();
/**
 * Tells our service which tries sent nothing, until it has heard it, so that those orders ask again on every device. Any part of the app
 * may ask for it at any time: it runs once.
 */
export async function giveBackUnsent(api: ApiClient, userId: string): Promise<void> {
  if (telling.has(userId)) return;
  telling.add(userId);
  const tries = waitTries(userId);
  const left = () => tries.list().filter((one) => one.is === 'unsent' && !one.told);
  /** Whoever signs in again starts it again. */
  let signedOut = false;
  try {
    for (let turn = 0; !signedOut && left().length > 0; turn += 1) {
      if (turn > 0) await pause(AGAIN_MS[Math.min(turn, AGAIN_MS.length) - 1]!);
      for (const each of left())
        await ifTryIsFree(each, async () => {
          const one = tries.of(each.by);
          if (one?.is !== 'unsent' || one.told) return;
          const said = await tellNotSent(api, one.id, one.by);
          if (said.ok) tries.put({ ...one, told: true });
          else signedOut ||= said.reason === 'unauthorized' || said.reason === 'aborted';
        });
    }
  } finally {
    telling.delete(userId);
  }
}

/** Our service lists what it holds. A try that sent nothing and has the order all the same got it by a message that came late. */
export function heardOfWaits(api: ApiClient, userId: string, rows: readonly PriceAlert[]): void {
  const tries = waitTries(userId);
  const all = tries.list();
  for (const { wait } of rows) {
    const own = wait && ownTryOf(all, wait);
    if (own?.is === 'unsent' && own.told) tries.put({ ...own, told: false });
  }
  void giveBackUnsent(api, userId);
}

type Failed = Extract<ApiResult<never>, { ok: false }>;
/** Every try from here that sent nothing lets go of this order. Null: our service has heard them all. */
async function letGo(api: ApiClient, tries: ReturnType<typeof waitTries>, own: readonly WaitTry[]): Promise<Failed | null> {
  for (const one of own) {
    const said = await tellNotSent(api, one.id, one.by);
    if (!said.ok) return said;
    tries.put({ ...one, told: true });
  }
  return null;
}

/**
 * Asks our service for an order that waited, in that order's turn. Unread: nobody can say who has it, so nothing may go out. Moved: it was
 * written on the exchange we traded on before, so it ended. What was
 * taken is still kept as unsent: whoever sends it writes down first that it leaves.
 */
export async function takeWaitHere(api: ApiClient, userId: string, id: string): Promise<WaitTry | 'answered' | 'moved' | 'unread'> {
  const tries = waitTries(userId);
  madeHere.add(id);
  const before = tries.list().filter((one) => one.id === id && one.is === 'unsent');
  const untold = before.filter((one) => !one.told);
  if (await letGo(api, tries, untold)) return 'unread';
  for (let ask = 0; ask < 2; ask += 1) {
    // No other try, here or on another device, has this name. Two order keys can be equal: a clock makes them.
    const mine: WaitTry = { id, by: crypto.randomUUID(), at: Date.now(), is: 'unsent', told: false, proof: null };
    tries.put(mine);
    const answer = await takeWait(api, id, mine.by);
    if (answer === 'taken') return mine;
    if (answer === 'unread') return 'unread';
    tries.drop(mine.by);
    if (answer === 'moved') return 'moved';
    // Somebody has it. That can be an earlier try from here, whose message came late.
    if (before.length === 0 || ask > 0) return 'answered';
    if (await letGo(api, tries, before)) return 'unread';
  }
  return 'answered';
}

/** The person lets it pass. A try from here that sent nothing is no answer of theirs, so it lets go first. */
export async function passWait(api: ApiClient, userId: string, id: string): ReturnType<typeof answerWait> {
  return inWaitTurn(id, async () => {
    const tries = waitTries(userId);
    const own = tries.list().filter((one) => one.id === id && one.is === 'unsent');
    return (await letGo(api, tries, own)) ?? answerWait(api, id, 'passed');
  });
}
