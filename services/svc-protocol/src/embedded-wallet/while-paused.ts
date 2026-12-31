import type { Pause, PauseReader, SignInReader } from '@intafaced/feature-kit';
import { z } from 'zod';
import type { Held } from '../keeper/while-frozen.js';
import type { NotWith } from '../keeper/which-wallet.js';
import { closesOrTakesBack } from './closes-a-trade.js';
import type { Stopped } from './what-leaves.js';

export interface Transaction {
  readonly chainId: number;
  readonly from: string;
  readonly to: string;
  readonly value: string;
  readonly data: string;
  /** Its number among the wallet's own. */
  readonly nonce: number;
}
/** What a wallet that we made is asked to do. `key`: its key is taken out, or somebody else's passkey opens it from now on. */
export type Act =
  | ({ readonly is: 'transaction' } & Transaction)
  | {
      readonly is: 'typed';
      readonly from: string;
      readonly primaryType: string;
      readonly types: Readonly<Record<string, unknown>>;
      /** Whose contract reads it, and on which network. */
      readonly domain: Readonly<Record<string, unknown>>;
      readonly message: Readonly<Record<string, unknown>>;
    }
  /** A sentence. How many bytes it has, as they are signed. */
  | { readonly is: 'message'; readonly bytes: number }
  | { readonly is: 'key' };
/** What somebody who is signed in was given instead of a passkey: when, and in which session. */
export interface Ticket {
  readonly at: Date;
  readonly sessionId: string;
}
/**
 * `old ticket`: it was given out before the account was paused, or before it came back. `signed out`: whoever it was given to has signed out since, there or
 * everywhere. `sign in again`: this one thing goes only right after a sign-in.
 */
export type StaysHere = Held | NotWith | Stopped | 'old ticket' | 'signed out' | 'sign in again';
export type MayLeave = (userId: string, act: Act, ticket: Ticket | null) => Promise<StaysHere | null>;
/** So long after signing in the key can be taken out. */
export const FRESH_MS = 10 * 60_000;

/** These only take back what was promised before. Each with exactly its fields, since those are what the signature says. */
const TAKES_BACK: Readonly<Record<string, string>> = {
  // A payment that was signed and hasn't gone in.
  CancelAuthorization: 'address authorizer,bytes32 nonce',
  // The money in a link that nobody has collected, to whoever made it.
  TakeBack: 'bytes32 link',
  // A savings plan puts nothing in any more.
  StopSavings: 'address person,uint256 number',
  // An order that waits.
  OrderCancellations: 'bytes[] orderUids',
};
const fieldsOf = (fields: unknown): string | null =>
  Array.isArray(fields) ? fields.map((one: { type?: unknown; name?: unknown } | null) => `${one?.type} ${one?.name}`).join(',') : null;

const isNothing = (value: string): boolean => /^0x0*$/.test(value);
/** `approve(somebody, 0)`: from then on nobody can fetch that coin with it. */
const ENDS_A_RIGHT = /^0x095ea7b30{24}[0-9a-f]{40}0{64}$/i;

function takesBack(act: Act): boolean {
  if (act.is === 'typed')
    return Object.hasOwn(TAKES_BACK, act.primaryType) && fieldsOf(act.types[act.primaryType]) === TAKES_BACK[act.primaryType];
  return act.is === 'transaction' && isNothing(act.value) && ENDS_A_RIGHT.test(act.data);
}

/** The practice exchange, and what it calls one act of an account (`practiceTypedData` in packages/venue-practice). */
const THERE = z.strictObject({ name: z.literal('INTAFACED Practice'), version: z.literal('1'), chainId: z.number() });
const ACT_THERE = [
  'string venue',
  'string owner',
  'string subAccount',
  'string signer',
  'string signerRole',
  'string kind',
  'string payload',
  'string nonce',
].join(',');
const PAYS_BACK = z.strictObject({
  kind: z.literal('repay'),
  asset: z.string(),
  amount: z.string().regex(/^\d+(\.\d+)?$/),
  moveKey: z.string(),
  /** Until when it may land. */
  expiresAfter: z.string().optional(),
});
/**
 * A loan on the person's own coins, paid back with their own dollars, both at the exchange. No money leaves the account: the debt gets smaller and the coins
 * behind it come free there. Any field that nobody here knows makes it something else.
 */
function paysLoanBack(act: Act): boolean {
  if (act.is !== 'typed' || act.primaryType !== 'Action' || fieldsOf(act.types.Action) !== ACT_THERE) return false;
  if (!THERE.safeParse(act.domain).success) return false;
  const { owner, signer, signerRole, subAccount, kind, payload } = act.message;
  const isTheirs = [owner, signer].every((one) => typeof one === 'string' && one.toLowerCase() === act.from.toLowerCase());
  if (!isTheirs || signerRole !== 'owner' || subAccount !== '' || kind !== 'repay' || typeof payload !== 'string') return false;
  try {
    return PAYS_BACK.safeParse(JSON.parse(payload)).success;
  } catch {
    return false;
  }
}

/**
 * While an account is paused, the wallet we made for its person gives nothing away: no money, no right, no signature that somebody could use elsewhere, and
 * not its key. Asked right before it signs, and the answer is never kept, so it counts whoever asks and with whatever page. What only takes something back
 * goes at once, and so does what pays a loan back. Decided by what is signed, and not by what a page calls it.
 */
export function whilePaused(deps: {
  readonly pauses: PauseReader;
  readonly signIns: SignInReader;
  readonly now?: () => number;
  /** Somebody can borrow on their coins at the practice exchange. */
  readonly isLent?: boolean;
  /** The contract for protected accounts on that network. It has a rule of its own for what goes there. */
  readonly keeperOn: (chainId: number) => string | undefined;
  /** Whether a call to that contract takes nothing out and loosens nothing. */
  readonly tightens: (call: { readonly chainId: number; readonly data: string }) => Promise<boolean>;
  readonly keptBack: (userId: string, call: { chainId: number; from: string; data: string }) => Promise<Held | NotWith | null>;
  /** What its person has said about payments, and their limit for a day. Asked last, because the answer counts it. What pays nobody it tells at once. */
  readonly pays: (userId: string, act: Act) => Promise<Stopped | null>;
}): MayLeave {
  const toKeeper = (act: Transaction): boolean =>
    isNothing(act.value) && act.to.toLowerCase() === deps.keeperOn(act.chainId)?.toLowerCase();

  /** Null: it may be signed. `ticket` null: a passkey asks. */
  return async (userId: string, act: Act, ticket: Ticket | null): Promise<StaysHere | null> => {
    const [known, signIn] = await Promise.all([
      deps.pauses.paused(userId).catch((): Pause | null => null),
      ticket && deps.signIns.signInOf(ticket.sessionId).catch(() => 'unanswered' as const),
    ]);
    if (ticket !== null) {
      if (known !== null && known.changedAt !== null && ticket.at <= known.changedAt) return 'old ticket';
      if (signIn !== 'unanswered' && (!signIn?.isOpen || signIn.userId !== userId)) return 'signed out';
    }
    // A stop waits for nobody. Everything else there does, as long as nobody can say whether whoever was given this ticket is still signed in with it.
    const isOpen = ticket === null || (known !== null && signIn !== 'unanswered');
    if (act.is === 'transaction' && toKeeper(act) && !isOpen && !(await deps.tightens(act).catch(() => false))) return 'unanswered';
    if (act.is === 'transaction' && toKeeper(act)) return (await deps.keptBack(userId, act)) ?? deps.pays(userId, act);
    if (takesBack(act) || (deps.isLent === true && paysLoanBack(act))) return null;
    if (known === null || signIn === 'unanswered') return 'unanswered';
    if (known.now) return closesOrTakesBack(act, (deps.now ?? Date.now)()) ? null : 'frozen';
    const isFresh = signIn !== null && (deps.now ?? Date.now)() - Date.parse(signIn.since) <= FRESH_MS;
    return act.is === 'key' && !isFresh ? 'sign in again' : deps.pays(userId, act);
  };
}
