/**
 * A start is several signatures. Its number is made with its form and kept in this browser before the first call, and our service answers the same call
 * again with what stands. So a lost answer, a wallet that said no or a reload never leave a second one behind: the same press goes on.
 *
 * An idea and a copy of a trader begin in the same way, so what a wallet is asked for is held against the same few messages for both.
 */
import type { STRATEGY_RUNS_START, strategyRunSignedSchema } from '@intafaced/contracts/trade-strategy-runs-procedures';
import type { z } from 'zod';
import type { SignRequest, SignResult } from '../../../features/protocol/plain';
import { walletTypedData } from '../../../features/trade/venue-api';
import type { ApiResult } from '../../../shared/api';
import type { Dec } from '../../plug';
import type { AloneStarted, AloneTell } from '../../plug/alone';
import type { Store } from '../store';
import type { Venue } from '.';
import { movesInto, wrongWith, type Allowed } from './may-sign';
import { isLost, isSaid, OTHER, OVER, SILENT, type Failure } from './said';

export type Signature = z.input<typeof strategyRunSignedSchema>;
type Answer = z.output<(typeof STRATEGY_RUNS_START)['output']>;
type Typed = NonNullable<Answer['sign']>['typedData'];

/** Between a signature and the next one the exchange has to answer. */
export const AGAIN_MS = [600, 1_500, 3_000] as const;
/** Four signatures, and a lost answer after each of them. */
export const MOST_ROUNDS = 16;

export interface Start {
  readonly id: string;
  /** Something of it stands from an earlier press. */
  readonly begun: boolean;
  /** The most that may move into its account. */
  readonly money: Dec;
  /** Where somebody begins anew. */
  readonly again: string;
  /** Writes it down before anything is asked. An answer: there is something in its way, and nothing begins. */
  readonly first: (changed: () => boolean) => Promise<AloneStarted | null>;
  readonly drop: () => void;
  /** What they read when our service answers with another run of the same thing that stands already. */
  readonly stands: (state: NonNullable<Answer['run']>['state']) => string;
  /** Our service has a run under this number, or nobody can say. */
  readonly isThere: () => Promise<boolean>;
  readonly call: (owner: string, signed: Signature | null) => Promise<ApiResult<Answer>>;
  /** What they haven't said yes to. Null: nothing. */
  readonly asks: (answer: Answer) => { readonly verdict: string; readonly says: string; readonly big: boolean } | null;
  /** `begun` null: it is over for good. */
  readonly saysNo: (failure: Failure, begun: boolean | null) => string;
}
export interface SigningDeps {
  readonly userId: Store<string | null>;
  readonly address: Store<string | null>;
  readonly venue: () => Venue | null;
  readonly sign: (request: SignRequest, chainId: number) => Promise<SignResult>;
  readonly wait: (ms: number) => Promise<void>;
}

/** For `isThere`. */
export async function hasRun(
  asked: Promise<ApiResult<{ readonly runs: readonly { readonly runId: string }[] }>>,
  id: string,
): Promise<boolean> {
  const listed = await asked;
  return !listed.ok || listed.data.runs.some((one) => one.runId === id);
}
export const no = (words: string, begun = false): AloneStarted => ({ is: 'no', words, begun });
/** All tabs of a browser share this, so the same thing is being started in one of them at a time, however quick somebody is. */
export async function inOneTab(what: string, work: () => Promise<AloneStarted>): Promise<AloneStarted> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return work();
  return locks.request(what, { ifAvailable: true }, (held) =>
    held
      ? work()
      : no('It is being started in another tab right now, so nothing was started here. Go on there, or close that tab first.', true),
  );
}

export function createSigning({ userId, address, venue: venueNow, sign: signs, wait }: SigningDeps) {
  /** One signature, after everything in it was held against what the person read. */
  async function signed(
    typed: Typed,
    allowed: Allowed,
    by: { owner: string; venue: Venue; /** What that leaves as it is. */ so: string },
  ): Promise<{ signature: string } | { words: string }> {
    const wrong = wrongWith(typed as Parameters<typeof wrongWith>[0], allowed, { owner: by.owner, venue: by.venue.id });
    if (wrong) return { words: wrong };
    const a = await signs(
      { kind: 'typedData', typedData: walletTypedData(typed as Parameters<typeof walletTypedData>[0]) },
      by.venue.chainId,
    );
    if (a.status === 'signed') return { signature: a.signature };
    if (a.status === 'rejected') return { words: `You turned it down in your wallet, so ${by.so}.` };
    return { words: a.status === 'failed' ? a.message : `Your wallet didn’t sign it, so ${by.so}.` };
  }

  /**
   * What a wallet signed here, by wallet and exact message. Whatever the answer to it was, the same message is never put before the wallet a second time:
   * the service asks for it again as long as it hasn't done its work, and then gets this one. Another person starts with none.
   */
  let signatures: { readonly user: string; readonly by: Map<string, Signature> } | null = null;
  const signedBy = (user: string): Map<string, Signature> => {
    if (signatures?.user !== user) signatures = { user, by: new Map() };
    return signatures.by;
  };
  const messageOf = (owner: string, sign: { readonly actionKey: string; readonly digest: string }): string =>
    [owner, sign.actionKey, sign.digest].join(' ');

  async function start(one: Start, tell: AloneTell): Promise<AloneStarted> {
    const [user, owner, venue] = [userId.read(), address.read(), venueNow()];
    let { begun } = one,
      // All that was signed in this press opens its account. No money moves before the next step, and that one comes with a run.
      onlyOpened = false;
    if (user === null) return no('Sign in first.', begun);
    if (owner === null) return no('Open your wallet first.', begun);
    if (venue === null) return no('The exchange couldn’t be asked right now. Try again in a moment.', begun);
    const changed = (): boolean => userId.read() !== user || address.read() !== owner;
    const inItsWay = await one.first(changed);
    if (inItsWay) return inItsWay;
    const done = signedBy(user);
    let signature: Signature | null = null,
      misses = 0;
    for (let round = 0; round < MOST_ROUNDS; round += 1) {
      const answer: ApiResult<Answer> = await one.call(owner, signature);
      if (changed()) return no(OTHER, begun);
      if (!answer.ok) {
        // The same call with the same signature is the question "did that work?".
        if (isLost(answer)) {
          const ms = AGAIN_MS[misses++];
          if (ms === undefined)
            return signature === null && isSaid(answer) ? no(one.saysNo(answer, null), begun) : { is: 'unanswered', words: SILENT };
          await wait(ms);
          if (changed()) return no(OTHER, begun);
          continue;
        }
        if (OVER.has(answer.code ?? '')) {
          one.drop();
          return no(one.saysNo(answer, null));
        }
        // An account alone is nothing to go on with, and whoever started it has to hear that it didn't start.
        const isThere = !onlyOpened || (await one.isThere());
        // The list was somebody else's.
        if (changed()) return no(OTHER, begun);
        begun &&= isThere;
        return no(one.saysNo(answer, begun), begun);
      }
      const { run, sign } = answer.data;
      // Pressed on two devices at once: our service stored the other one, so this start stands nowhere and moved no money.
      if (run && run.runId !== one.id) {
        one.drop();
        return no(one.stands(run.state));
      }
      if (run !== null || (sign !== null && sign.step !== 'open_account')) [begun, onlyOpened] = [true, false];
      const asks = one.asks(answer.data);
      if (asks) return { is: 'asks', ...asks, begun: begun && !onlyOpened };
      if (run?.state === 'over') {
        one.drop();
        return no(run.ended ? `It is over already. ${run.ended.words}` : `It is over already. ${one.again}`);
      }
      if (!sign) {
        if (run?.state === 'running') {
          one.drop();
          return { is: 'trades', id: one.id };
        }
        // Everything is signed, and the exchange hasn't said yes yet.
        await wait(AGAIN_MS[1]);
        if (changed()) return no(OTHER, begun);
        signature = null;
        continue;
      }
      const before = done.get(messageOf(owner, sign));
      if (before) {
        // It hasn't done its work yet. Right after it was brought, that takes a moment.
        if (signature === before) {
          const ms = AGAIN_MS[misses++];
          if (ms === undefined) return { is: 'unanswered', words: SILENT };
          await wait(ms);
          if (changed()) return no(OTHER, begun);
        }
        signature = before;
        if (!begun) [begun, onlyOpened] = [true, true];
        continue;
      }
      misses = 0;
      const account = run?.account ?? '';
      const allowed: Allowed | null =
        sign.step === 'open_account'
          ? { step: 'open_account' }
          : sign.step === 'app_fee'
            ? venue.fee && { step: 'app_fee', account, builder: venue.fee.to, mostBps: venue.fee.mostBps }
            : sign.step === 'move_money'
              ? { step: 'move_money', account, most: one.money }
              : { step: 'let_it_trade', account };
      if (!allowed) return no('What your wallet would sign isn’t what you were shown. Nothing was signed.', begun);
      tell(sign.step, sign.step === 'move_money' ? (movesInto(sign.typedData as Parameters<typeof movesInto>[0]) ?? undefined) : undefined);
      const by = await signed(sign.typedData, allowed, { owner, venue, so: 'it doesn’t trade' });
      if ('words' in by) return no(by.words, begun);
      if (changed()) return no(OTHER, begun);
      if (!begun) [begun, onlyOpened] = [true, true];
      signature = { actionKey: sign.actionKey, signature: { digest: sign.digest, signature: by.signature, signedBy: owner } };
      done.set(messageOf(owner, sign), signature);
    }
    return { is: 'unanswered', words: SILENT };
  }
  return { start, signed, signedBy, messageOf };
}
