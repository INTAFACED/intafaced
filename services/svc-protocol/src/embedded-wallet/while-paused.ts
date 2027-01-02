import type { Pause, PauseReader, SignInReader } from '@intafaced/feature-kit';
import type { Held } from '../keeper/while-frozen.js';
import type { NotWith } from '../keeper/which-wallet.js';
import { closesOrTakesBack, paysLoanBack } from './closes-a-trade.js';
import type { ClosesFor } from './closing-approval.js';
import { endsOwnOrder } from './exits.js';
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
  // A single-use card, or one that somebody else holds, pays nothing any more.
  EndCard: 'bytes32 cardId',
  // An order that waits.
  OrderCancellations: 'bytes[] orderUids',
};
const fieldsOf = (fields: unknown): string | null =>
  Array.isArray(fields) ? fields.map((one: { type?: unknown; name?: unknown } | null) => `${one?.type} ${one?.name}`).join(',') : null;

const isNothing = (value: string): boolean => /^0x0*$/.test(value);
/** `approve(somebody, 0)`: from then on nobody can fetch that coin with it. */
const ENDS_A_RIGHT = /^0x095ea7b30{24}([0-9a-f]{40})0{64}$/i;
/** Of a contract that we don't know, 0 can also be the name of a thing, and then this gives it away. To nobody it takes back in both. */
function endsRight({ value, data, chainId, to }: Transaction, isCoin: IsCoin): boolean {
  const who = isNothing(value) ? ENDS_A_RIGHT.exec(data)?.[1] : undefined;
  return who !== undefined && (/^0+$/.test(who) || isCoin({ chainId, token: to.toLowerCase() }));
}
type IsCoin = (coin: { readonly chainId: number; readonly token: string }) => boolean;

function takesBack(act: Act, isCoin: IsCoin): boolean {
  if (act.is === 'typed')
    return Object.hasOwn(TAKES_BACK, act.primaryType) && fieldsOf(act.types[act.primaryType]) === TAKES_BACK[act.primaryType];
  return act.is === 'transaction' && (endsRight(act, isCoin) || endsOwnOrder(act, act.from));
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
  /** Whether that contract is a coin we know, of which 0 is an amount. */
  readonly isCoin: IsCoin;
  /** The contract for protected accounts on that network. It has a rule of its own for what goes there. */
  readonly keeperOn: (chainId: number) => string | undefined;
  /** Whether a call to that contract takes nothing out and loosens nothing. */
  readonly tightens: (call: { readonly chainId: number; readonly data: string }) => Promise<boolean>;
  readonly keptBack: (userId: string, call: { chainId: number; from: string; data: string }) => Promise<Held | NotWith | null>;
  /** What its person has said about payments, and their limit for a day. Asked last, because the answer counts it. What pays nobody it tells at once. */
  readonly pays: (userId: string, act: Act) => Promise<Stopped | null>;
  /** Whether it is the permission with which our own service closes for them, for a few minutes (`closing-approval.ts`). Absent: no permission goes. */
  readonly closesFor?: ClosesFor;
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
    // Without an answer nobody can say whether whoever was given this ticket is still signed in with it. Only what tightens protected money waits for nobody.
    const isOpen = ticket === null || (known !== null && signIn !== 'unanswered');
    const isKeeper = act.is === 'transaction' && toKeeper(act);
    // Paused, or nobody can say it: whoever has this wallet open could take over an account with it and name their own friends there.
    const isFree = isOpen && !(isKeeper && (known === null || known.now));
    if (!isFree && !(isKeeper && (await deps.tightens(act).catch(() => false))))
      return isOpen && known?.now === true ? 'frozen' : 'unanswered';
    if (isKeeper) return (await deps.keptBack(userId, act)) ?? deps.pays(userId, act);
    const now = (deps.now ?? Date.now)();
    if (takesBack(act, deps.isCoin) || (deps.isLent === true && paysLoanBack(act, now))) return null;
    if (known === null || signIn === 'unanswered') return 'unanswered';
    if (known.now) return closesOrTakesBack(act, now) || (act.is === 'typed' && (await deps.closesFor?.(userId, act))) ? null : 'frozen';
    const isFresh = signIn !== null && now - Date.parse(signIn.since) <= FRESH_MS;
    return act.is === 'key' && !isFresh ? 'sign in again' : deps.pays(userId, act);
  };
}
