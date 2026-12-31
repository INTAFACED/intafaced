import type { Pause, PauseReader } from '@intafaced/feature-kit';
import type { Held } from '../keeper/while-frozen.js';
import type { NotWith } from '../keeper/which-wallet.js';

export interface Transaction {
  readonly chainId: number;
  readonly from: string;
  readonly to: string;
  readonly value: string;
  readonly data: string;
}
/** What a wallet that we made is asked to do. `key`: its key is taken out, or somebody else's passkey opens it from now on. */
export type Act =
  | ({ readonly is: 'transaction' } & Transaction)
  | { readonly is: 'typed'; readonly primaryType: string; readonly types: Readonly<Record<string, unknown>> }
  | { readonly is: 'message' }
  | { readonly is: 'key' };
/** `old ticket`: it was given out before the account was paused, or before it came back. */
export type StaysHere = Held | NotWith | 'old ticket';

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

/**
 * While an account is paused, the wallet we made for its person gives nothing away: no money, no right, no signature that somebody could use elsewhere, and
 * not its key. Asked right before it signs, and the answer is never kept, so it counts whoever asks and with whatever page. What only takes something back
 * goes at once. Decided by what is signed, and not by what a page calls it.
 */
export function whilePaused(deps: {
  readonly pauses: PauseReader;
  /** The contract for protected accounts on that network. It has a rule of its own for what goes there. */
  readonly keeperOn: (chainId: number) => string | undefined;
  readonly keptBack: (userId: string, call: { chainId: number; from: string; data: string }) => Promise<Held | NotWith | null>;
  /** Whether this very transfer of the network's own coin goes although the account is paused. Left out: none does. */
  readonly alsoWhilePaused?: (userId: string, transfer: Transaction) => Promise<boolean>;
}) {
  const toKeeper = (act: Transaction): boolean =>
    isNothing(act.value) && act.to.toLowerCase() === deps.keeperOn(act.chainId)?.toLowerCase();

  /** Null: it may be signed. `ticketAt`: when the ticket that asks was given out. Null: a passkey asks. */
  return async (userId: string, act: Act, ticketAt: Date | null): Promise<StaysHere | null> => {
    const known: Pause | null = await deps.pauses.paused(userId).catch(() => null);
    if (known !== null && ticketAt !== null && known.changedAt !== null && ticketAt <= known.changedAt) return 'old ticket';
    if (act.is === 'transaction' && toKeeper(act)) return deps.keptBack(userId, act);
    if (takesBack(act)) return null;
    if (known === null) return 'unanswered';
    if (!known.now) return null;
    if (act.is !== 'transaction' || act.data !== '0x' || !deps.alsoWhilePaused) return 'frozen';
    return (await deps.alsoWhilePaused(userId, act)) ? null : 'frozen';
  };
}
