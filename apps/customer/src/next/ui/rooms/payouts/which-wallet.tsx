/**
 * Which wallet a payout is paid from and signed with, beside the one that is open here. A desk pays from the wallet we made, also while MetaMask is open, and
 * the service takes no other signature. So that one is named, its dollars are counted, and nobody holds a button that their open wallet can't answer.
 */
import { useSyncExternalStore, type JSX } from 'react';
import { noBetter } from '../../../base/cents.ts';
import type { Dec } from '../../../plug.ts';
import type { PayoutsPart } from '../../../plug/rooms/payouts.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import type { useOne } from '../family.tsx';
import { freeOf } from '../pay/pay-from.tsx';
import { sendsNow } from '../pay/parts.tsx';
import { short } from './words.ts';

const NOBODY = { read: () => null, watch: () => () => undefined };
export interface Signer {
  /** As a row names it. */
  readonly name: string;
  /** The same in a sentence. */
  readonly called: string;
  /** Another wallet is open, or theirs was cut off: which, in one sentence. Null: the right one is open. */
  readonly other: string | null;
  /** What can leave it now: its own dollars, and no more than their limit for 24 hours lets go. Savings join no payout. Null: nobody can say. */
  readonly most: Dec | null;
}
/** `signs`: the address that has to sign. Null: nobody has said yet, and then nothing is in the way. */
export function useSigner({ wallets }: PayoutsPart, signs: string | null): Signer {
  const { open = NOBODY, made = NOBODY } = wallets ?? {},
    now = useKnown(usePlug().pay?.now),
    [here, ours] = [useSyncExternalStore(open.watch, open.read, open.read), useSyncExternalStore(made.watch, made.read, made.read)],
    is = signs?.toLowerCase() ?? null,
    isOther = is !== null && (here === null ? !!now?.shut : here !== is),
    // What the one we made has is this wallet's only where it is the same one: somebody can have made a second one since.
    has = !now ? null : !isOther ? freeOf(now) : is === ours ? (now.ours ?? null) : null,
    goes = now && has !== null ? sendsNow({ ...now, most: has }) : null,
    called = is === null || is === ours ? 'your INTAFACED wallet' : short(is),
    name = now?.brought ?? 'Another wallet';
  return {
    name: isOther && is === ours ? 'Your INTAFACED wallet' : 'Your wallet',
    called,
    other: isOther ? (now?.shut ? `${name} isn’t connected.` : `${name} is open.`) : null,
    most: goes === null ? null : noBetter(goes),
  };
}
/** In place of what the open wallet can't sign. Once the right one is open, that is back. */
export function OpenSigner({ of, does, one }: { of: Signer; does: string; one: ReturnType<typeof useOne> }): JSX.Element {
  const openOurs = usePlug().spend?.openOurs;
  return (
    <div className="po-form">
      <p className="rk-note">{`${of.other} ${does} ${of.called}.`}</p>
      <button
        type="button"
        className="press"
        disabled={!!one.busy || !openOurs}
        onClick={() => void one.run('open', async () => openOurs?.())}
      >
        Open your INTAFACED wallet
      </button>
    </div>
  );
}
