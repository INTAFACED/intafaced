/**
 * Whether it is certain that nothing of a press went out. Of a transaction of a wallet that we made only `nothing` below says so, and its mark can't be
 * written anywhere else. What a page remembers may prove that something went out, never that it didn't: the phone or another tab may have sent since.
 */
import { HANDED_IN_TOLD } from '@intafaced/contracts/protocol-embedded-wallet-send';
import type { Handed } from './last-sent';
import { visitNow } from './leaving';
import type { ClientFailure, NothingSent, NotKnown, WaitsFor } from './provider-client';

type Sent = Pick<Handed, 'hash' | 'nonce' | 'call'>;
export interface Told<One extends Sent = Handed> {
  readonly wallet: string | null;
  readonly handed: readonly One[];
}

/** It may be out, or on its way, or it isn't: nobody can say yet. */
export const LOST: NotKnown = { ok: false, failure: 'down' };

export interface PressDeps<One extends Sent> {
  readonly address: string;
  readonly nonce: number;
  /** The visit it was pressed in. */
  readonly visit: number;
  /** What it does, as whoever hands it in writes it down. Null: that can't be said, so each one of its number may be it. */
  readonly call: () => string | null;
  /** Everything that whoever hands in for this wallet gave to the network, newest first. Null: no answer. */
  readonly handedIn: () => Promise<Told<One> | null>;
  /** What this page knew to be out, or on its way there, when it was pressed, and since. A sign-out doesn't take that from a press that is under way. */
  readonly known?: () => readonly Sent[];
}

export function pressOf<One extends Sent>({ address, nonce, visit, call, handedIn, known = () => [] }: PressDeps<One>) {
  let told: Told<One> | null = null;
  let isGiven = false;
  /** Whoever pressed isn't signed in any more, or signed in anew. */
  const left = (): boolean => visitNow() !== visit;
  /** Asks anew. After a sign-out nobody is asked, and an answer that comes then is for somebody else: the last one of this very press stays. */
  async function hear(): Promise<Told<One> | null> {
    if (left()) return told;
    const said = await handedIn().catch(() => null);
    if (!left() && said) told = said;
    return left() ? told : said;
  }
  const isIt = (one: Sent): boolean => one.nonce === nonce && (call() === null || one.call === call());
  /** The list has an end. Behind it nobody can say what became of a number. */
  const reaches = ({ handed }: Told<One>): boolean => handed.length < HANDED_IN_TOLD || handed.some((one) => one.nonce <= nonce);

  return {
    left,
    hear,
    /** From here on something of it may be signed or handed in. */
    given: (): void => void (isGiven = true),
    /**
     * It doesn't go out now, for this reason. That nothing of it is out either has two proofs, and without one of them the answer is `LOST`:
     * 1. nothing of it was signed or handed in, and whoever hands in, asked since it was pressed, says that this very one isn't out from before;
     * 2. `gone`: its number is used up for good by another one, and these are all of its kind that ever went in.
     */
    async nothing(
      failure: ClientFailure,
      { waits, gone }: { waits?: WaitsFor; gone?: readonly Sent[] } = {},
    ): Promise<NothingSent | NotKnown> {
      const now = (await hear()) ?? told;
      if (now?.wallet?.toLowerCase() !== address.toLowerCase()) return LOST;
      const out = [...now.handed, ...known()].filter(isIt);
      const isProven = gone ? out.every(({ hash }) => gone.some((one) => one.hash === hash)) : !isGiven && out.length === 0 && reaches(now);
      return isProven ? { ok: false, failure, nothingSent: true as NothingSent['nothingSent'], ...(waits ? { waits } : {}) } : LOST;
    },
  };
}
