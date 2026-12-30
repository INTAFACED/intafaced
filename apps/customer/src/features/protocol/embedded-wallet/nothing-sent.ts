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
  /** How far the closing of this person's sends had got. */
  readonly closed: number;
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
  /**
   * When this one isn't in that list, whoever hands in turns away every earlier press for it from now on, also from another tab or device. Answers like
   * `handedIn`, after it.
   */
  readonly close: () => Promise<Told<One> | null>;
  /** What this page knew to be out, or on its way there, when it was pressed, and since. A sign-out doesn't take that from a press that is under way. */
  readonly known?: () => readonly Sent[];
}

export function pressOf<One extends Sent>({ address, nonce, visit, call, handedIn, close, known = () => [] }: PressDeps<One>) {
  let told: Told<One> | null = null;
  let began: number | null = null;
  let isGiven = false;
  /** Whoever pressed isn't signed in any more, or signed in anew. */
  const left = (): boolean => visitNow() !== visit;
  /** Asks anew. After a sign-out nobody is asked, and an answer that comes then is for somebody else: the last one of this very press stays. */
  async function hear(): Promise<Told<One> | null> {
    if (left()) return told;
    const said = await handedIn().catch(() => null);
    if (!left() && said) {
      told = said;
      began ??= said.closed;
    }
    return left() ? told : said;
  }
  /** Another tab may have signed somebody else in, and this page doesn't know it yet: what is said then is about another wallet. */
  const isOurs = (said: Told<One> | null): said is Told<One> => said?.wallet?.toLowerCase() === address.toLowerCase();
  const isIt = (one: Sent): boolean => one.nonce === nonce && (call() === null || one.call === call());
  /** The list has an end. Behind it nobody can say what became of a number. */
  const reaches = ({ handed }: Told<One>): boolean => handed.length < HANDED_IN_TOLD || handed.some((one) => one.nonce <= nonce);

  return {
    left,
    hear,
    isOurs,
    /** What it heard at its start: it goes with whatever is handed in, so that this is turned away once somebody was told that it isn't sent. */
    closed: (): number => began ?? 0,
    /** From here on something of it may be signed or handed in. */
    given: (): void => void (isGiven = true),
    /**
     * It doesn't go out now, for this reason. That nothing of it is out either has two proofs, and without one of them the answer is `LOST`:
     * 1. nothing of it was signed or handed in here, and whoever hands in says that this very one isn't out, and has closed it in the same step: one from
     *    another tab or device that is still on its way doesn't go in any more;
     * 2. `gone`: its number is used up for good by another one, and these are all of its kind that ever went in.
     */
    async nothing(
      failure: ClientFailure,
      { waits, gone }: { waits?: WaitsFor; gone?: readonly Sent[] } = {},
    ): Promise<NothingSent | NotKnown> {
      // What is out, or was given away here, stays so: nothing is closed for it. And nobody is asked for somebody who left.
      if (!gone && (isGiven || left() || known().some(isIt))) return LOST;
      // Nor is anything closed for somebody else.
      if (!gone && (!isOurs(told ?? (await hear())) || left())) return LOST;
      const now = gone ? ((await hear()) ?? told) : await close().catch(() => null);
      if (!isOurs(now)) return LOST;
      const out = [...now.handed, ...known()].filter(isIt);
      const isProven = gone ? out.every(({ hash }) => gone.some((one) => one.hash === hash)) : out.length === 0 && reaches(now);
      return isProven ? { ok: false, failure, nothingSent: true as NothingSent['nothingSent'], ...(waits ? { waits } : {}) } : LOST;
    },
  };
}
