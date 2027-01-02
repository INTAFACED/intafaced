/** Savings, joined to their service: read every few seconds, and signed for only after the words were held against what the person read. */
import { overviewSchema, planSchema, toSignSchema, type SignPart, type ToSign } from '@intafaced/savings-contract';
import { z } from 'zod';
import { walletTypedData } from '../../../../features/trade/venue-api';
import { savesFromOurs } from '../../../base/brought';
import type { Known, Refused } from '../../../plug';
import type { SavingsPart } from '../../../plug/rooms/savings';
import { maybeSavings } from '../../money/savings';
import { derive } from '../../store';
import { press } from '../../pay/asked';
import type { RoomDeps } from '../index';
import { wrongPlan, wrongStop } from './may-sign';
import { asksSavings, AWAY, no, refusalOf } from './reading';

const wordsSchema = z.object({ id: z.string(), plan: planSchema, toSign: z.array(toSignSchema) });
const offSchema = z.object({ toSign: z.array(toSignSchema), overview: overviewSchema });
type Signed = { readonly part: SignPart; readonly signature: string };

export function createSavings(deps: RoomDeps): SavingsPart {
  const { userId, address, sign, alone } = deps;
  const { call, sure, said: now, again, bring, ended } = asksSavings(deps);
  /** One thing at a time for this person and this wallet, in every tab. Whoever signs is still the one who pressed. */
  async function during(work: (at: { person: string; mine: () => boolean }) => Promise<Refused | null>): Promise<Refused | null> {
    const [user, person] = [userId.read(), address.read()];
    if (user === null) return no('next.signed_out', 'Sign in first.');
    if (person === null) return no('next.no_wallet', 'Open your wallet first.');
    const done = await alone(person, () => work({ person, mine: () => userId.read() === user && address.read() === person }));
    again();
    return done ? done.done : no('next.elsewhere', 'Your wallet has an open request in another tab. Finish it first.');
  }
  const OTHER = no('next.other_account', 'Another account or wallet is open now. Nothing was signed.');
  const LEFT = no('next.left', 'You went back before it was signed. Nothing changed.');
  /** `by`: another wallet of theirs than the open one. `left`: they went back, so a late yes changes nothing. Left out where it ends something. */
  async function signAll(
    all: readonly ToSign[],
    mine: () => boolean,
    { by, left }: { by?: string | undefined; left?: AbortSignal | undefined },
  ): Promise<Signed[] | Refused> {
    const done: Signed[] = [];
    for (const { part, typedData } of all) {
      if (!mine()) return OTHER;
      const answer = await sign(
        { kind: 'typedData', typedData: walletTypedData(typedData as Parameters<typeof walletTypedData>[0]) },
        typedData.domain.chainId,
        by,
        left,
      );
      if (left?.aborted) return LEFT;
      if (answer.status === 'rejected') return no('next.wallet_rejected', 'You declined in your wallet. Nothing changed.');
      if (answer.status !== 'signed')
        return no('next.wallet_failed', answer.status === 'failed' ? answer.message : 'Your wallet didn’t sign it. Nothing changed.');
      done.push({ part, signature: answer.signature });
    }
    return mine() ? done : OTHER;
  }
  /** The signature that ends their approval for good. Savings that lie at the wallet they had before are ended by that one, whichever is open here. */
  async function endBy(
    { toSign, overview }: z.infer<typeof offSchema>,
    { person, mine }: { person: string; mine: () => boolean },
    { wrongly }: { wrongly: string },
  ): Promise<{ readonly declined: Refused } | Refused | null> {
    const by = overview.elsewhere,
      wrong = await wrongStop(toSign, { person: by ?? person, dollars: overview.dollars });
    if (wrong) return no('next.savings_differ', `${wrongly}${wrong}`);
    const signed = await signAll(toSign, mine, { by });
    if ('refused' in signed) return { declined: signed };
    const user = userId.read(),
      answer = await sure(() => call(overviewSchema, '/v1/off/sign', { signature: signed[0]!.signature }));
    if (answer.ok && user !== null) ended(user);
    return answer.ok ? null : refusalOf(answer);
  }
  return {
    owner: userId,
    wallet: address,
    now,
    ...(deps.brought && { brought: deps.brought }),
    openOurs: async () => void (await deps.openOurs?.()),
    on: ({ keep, most }) =>
      press(deps, ({ left }) =>
        during(async ({ person, mine }) => {
          const other = deps.brought?.read();
          if (other) return no('next.savings_ours', `${savesFromOurs(other)} Nothing was signed.`);
          const id = crypto.randomUUID(),
            words = await sure(() => call(wordsSchema, '/v1/plans', { id, keep, most }));
          if (!words.ok) return refusalOf(words);
          const seen = now.read();
          if (!('value' in seen)) return no('next.savings_unread', AWAY);
          const { plan, toSign } = words.data,
            wrong = await wrongPlan(toSign, plan, { person, keep, most, dollars: seen.value.dollars });
          if (wrong) return no('next.savings_differ', wrong);
          const signatures = await signAll(toSign, mine, { left });
          if ('refused' in signatures) return signatures;
          const user = userId.read();
          const over = user === null ? null : maybeSavings(user, plan);
          try {
            const answer = await sure(() => call(overviewSchema, `/v1/plans/${id}/sign`, { signatures }));
            return answer.ok ? null : refusalOf(answer);
          } finally {
            over?.();
          }
        }),
      ),
    off: () =>
      during(async (at) => {
        const answer = await sure(() => call(offSchema, '/v1/off', {}));
        if (!answer.ok) return refusalOf(answer);
        const { toSign, overview } = answer.data;
        if (toSign.length === 0) return null;
        // Those at the wallet we made are off as well. One they brought can't sign for it, so the page goes on asking for it (`end`).
        if (!overview.elsewhere && deps.brought?.read()) return null;
        const done = await endBy(answer.data, at, { wrongly: 'Your savings are off. ' });
        // It is off all the same. Signed, it is off even if somebody took over our service.
        return done && 'declined' in done ? null : done;
      }),
    end: () =>
      during(async (at) => {
        // Asked anew: another tab or device may have signed it, or switched them on again.
        const answer = await sure(() => call(offSchema, '/v1/off'));
        if (!answer.ok) return refusalOf(answer);
        const { toSign, overview } = answer.data,
          other = overview.elsewhere ? null : deps.brought?.read();
        if (toSign.length === 0) return null;
        if (other) return no('next.savings_ours', `${savesFromOurs(other)} Nothing was signed.`);
        const done = await endBy(answer.data, at, { wrongly: '' });
        if (done && 'declined' in done) return done.declined;
        // Switched on again while the wallet asked: nothing is left to end, and what is on stays on.
        return done?.refused === 'savings.not_on' ? null : done;
      }),
    waits: derive((get): Known<string | null> => {
      const is = get(now);
      return 'value' in is ? { ...is, value: is.value.canSignStop ? 'Sign once to end your approval for deposits.' : null } : is;
    }),
    // By the amount alone: pressed twice it is one question, and the service brings it once.
    bring: (need) => bring(`wallet:${need}`, need),
    async attempt(what) {
      const answer = await call(overviewSchema, '/v1/practice', { what });
      again();
      return answer.ok ? null : refusalOf(answer);
    },
  };
}
