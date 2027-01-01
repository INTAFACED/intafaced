/**
 * Which account stands behind an address. Where an account can be copied, the copy takes the place of the one before it, and clearing it brings that
 * one back: the address stays the same, and everything that was read under it is about another account. Each answer says which one it read. So the
 * first answer about another one, whichever tab or device the change was made in, ends all that was read before it, and nothing of two accounts is
 * ever added up. An exchange where an address has one account for good says nothing here, and nothing happens.
 */
import { accountAnswerSchema, type AccountAnswer } from '@intafaced/contracts/protocol-venue-account';
import type { ApiResult } from './api';

/** What svc-trade says of an address that was never connected for trading here, or was taken off it: it shows nothing of the account behind it. */
export const UNCONNECTED = 'trade.wallet_connection_none';

/** Empties what was read under this address without telling anybody, and gives back what tells them. */
type Clear = (owner: string) => () => void;

/** `at`: the newest answer about it, by the exchange's own clock. An account can come back, so its number alone doesn't say which is newer. */
const stands = new Map<string, { readonly account: string; readonly at: number }>();
const turns = new Map<string, number>();
const clears = new Set<Clear>();
const watchers = new Set<() => void>();

/** `before`: the answer is older than one that already said that another account stands there. It says nothing any more, and is asked for again. */
export function accountHeard(owner: string, { venueId = '', account, asOf }: AccountAnswer): 'now' | 'before' {
  if (account === undefined) return 'now';
  const who = owner.toLowerCase();
  const [key, at] = [`${venueId} ${who}`, Date.parse(asOf)];
  const known = stands.get(key);
  const another = known !== undefined && known.account !== account;
  if (another && !(at > known.at)) return 'before';
  stands.set(key, { account, at: Math.max(at, known?.at ?? at) });
  if (another) becomesAnother(who);
  else if (!known) tellAll();
  return 'now';
}
/** Our service has just put another account behind this address, or brought one back: what was read before that is over, also before the next answer. */
export function accountChanged(owner: string, account: string): void {
  const who = owner.toLowerCase();
  const changed = [...stands].filter(([key, one]) => key.endsWith(` ${who}`) && one.account !== account);
  for (const [key, { at }] of changed) stands.set(key, { account, at });
  if (changed.length > 0) becomesAnother(who);
}
function becomesAnother(who: string): void {
  // first all of it is empty, then it counts as another one, and only then somebody looks
  const tells = Array.from(clears, (clear) => clear(who));
  turns.set(who, accountTurn(who) + 1);
  for (const tell of tells) tell();
  tellAll();
}
function tellAll(): void {
  for (const watcher of Array.from(watchers)) watcher();
}

/** How often another account came to stand behind this address since the page was opened. */
export const accountTurn = (owner: string): number => turns.get(owner.toLowerCase()) ?? 0;
/** The account the last answers were about. Null: nobody knows yet, or the exchange says no such thing. */
export function accountStanding(owner: string): string | null {
  for (const [key, one] of stands) if (key.endsWith(` ${owner.toLowerCase()}`)) return one.account;
  return null;
}

export function clearsWithAccount(clear: Clear): void {
  clears.add(clear);
}
/** Also calls when it is heard for the first time which one stands there. */
export function watchAccountTurns(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

const askers = new Set<(owner: string) => void>();
/** Hears that a wallet was just connected for trading: whoever was told before that it isn't says nothing of it any more, and asks again now. */
export const asksOnceConnected = (ask: (owner: string) => void): void => void askers.add(ask);
export function accountConnected(owner: string): void {
  for (const ask of askers) ask(owner.toLowerCase());
}

const AGAIN_MS = 250;
const ASKED_MOST = 5;
/**
 * One read about the account behind an address, for every read whose answer can say which one it was. An answer that was still on its way, or was kept
 * somewhere, while another account came to stand there is never given on: it is asked for again.
 */
export async function ofStandingAccount<T>(owner: string, ask: () => Promise<ApiResult<T>>, signal?: AbortSignal): Promise<ApiResult<T>> {
  for (let asked = 1; ; asked += 1) {
    const answer = await ask();
    if (!answer.ok || signal?.aborted) return answer;
    const said = accountAnswerSchema.safeParse(answer.data);
    if (!said.success || accountHeard(owner, said.data) === 'now') return answer;
    if (asked >= ASKED_MOST) return { ok: false, reason: 'unreachable', message: '' };
    await new Promise((go) => setTimeout(go, AGAIN_MS));
    if (signal?.aborted) return { ok: false, reason: 'aborted', message: '' };
  }
}
