/**
 * Paying a partner out of one's own wallet, the browser's half: a service of ours has offered the payment, and here the wallet signs it once. What it signs is
 * worked out here again from what the person read, so a service can change no word of it. The same call again is the same payment: what is signed already is
 * only read. What became of it stands in `read`.
 */
import { SPEND_READ, SPEND_SIGN, SPEND_WORDS, type Spend } from '@intafaced/personal-pay-contract';
import { openSchema } from '@intafaced/money-contract/schemas';
import { WAYS } from '@intafaced/money-contract/ways';
import type { ZodType } from 'zod';
import { compare, dec } from '../../../data/decimal';
import { walletTypedData } from '../../../features/trade/venue-api';
import type { ApiResult } from '../../../shared/api';
import type { Dec, Refused } from '../../plug';
import type { RoomDeps } from '../rooms/index';
import type { Press } from './asked';
import { wardSays } from './limit-says';
import { wrongSpend } from './may-sign';
import { otherWallet, refusalOf } from './words';

export type SpendDeps = Pick<RoomDeps, 'api' | 'userId' | 'address' | 'brought' | 'shut' | 'connect' | 'sign' | 'alone' | 'moved'>;
export interface SpendRead {
  readonly amount: Dec;
  /** Our part of it. */
  readonly ours: Dec;
  /** What the page said comes out of their savings. The wallet pays the rest. Left out: nothing does. */
  readonly savings?: Dec | undefined;
  /** Who is paid, as the page named them. */
  readonly payee: string;
  /** The wallet of whoever makes it, where the page was told. */
  readonly partner?: string | undefined;
  /** The page said that the dollars go straight to the partner. Then its address is made for this payment alone, and has to carry the partner's signature. */
  readonly straight?: true | undefined;
  /** Whether the text that is signed says what the person read. */
  readonly fits: (agreed: string) => boolean;
}
type Call<T> = { readonly method: 'GET' | 'POST'; readonly path: string; readonly output: ZodType<T> };
const TRIES_MS = [800, 2_500];
const no = (refused: string, words: string): Refused => ({ refused, words });
const OTHER = no('next.other_account', 'You switched accounts. Nothing was sent.');
const LEFT = no('next.left', 'You went back before it was signed. Nothing was sent.');
const UNSIGNED = 'Connection lost before your wallet signed. Nothing was paid. Try again once you’re back online.';
const UNANSWERED = 'Your wallet’s answer never came. Nothing was paid. Try again.';
const equal = (a: Dec, b: Dec): boolean => {
  const [one, other] = [dec(a), dec(b)];
  return one !== null && other !== null && compare(one, other) === 0;
};
const isLost = (r: ApiResult<unknown>): boolean => !r.ok && ['uncertain', 'unreachable', 'invalid_response'].includes(r.reason);

/** One question to the service of payments. The same question again gives the same answer, so a lost one is asked again. */
export const asksPay =
  (api: SpendDeps['api'], wait = (ms: number) => new Promise<void>((go) => setTimeout(go, ms))) =>
  async <T>(call: Call<T>, params: Readonly<Record<string, string>> = {}, body?: unknown): Promise<ApiResult<T>> => {
    const path = call.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name] ?? '')),
      ask = () =>
        api().scopedRest('people-pay', path, call.output, { method: call.method, ...(call.method === 'POST' ? { body: body ?? {} } : {}) });
    let last = await ask();
    for (const ms of TRIES_MS) {
      if (!isLost(last)) break;
      await wait(ms);
      last = await ask();
    }
    return last;
  };

export function createSpends({ api, userId, address, shut, connect, sign, alone, moved }: SpendDeps, ask = asksPay(api)) {
  /** What this page handed in, whether an answer came or not. */
  const handedIn = new Set<string>();
  const signOnce = async (
    id: string,
    read: SpendRead,
    { user, from, name, left }: Press & { readonly user: string; readonly from: string },
  ): Promise<Spend | Refused> => {
    /** Before each question and after each yes. What the wallet says after they left, or opened another one, counts for nothing. */
    const since = (): Refused | null =>
        userId.read() !== user
          ? OTHER
          : left?.aborted
            ? LEFT
            : address.read() !== from
              ? otherWallet(shut?.read() ?? (name !== null && address.read() === null ? { name } : null))
              : null,
      // One they brought pays all of it: savings fill the wallet we made, and no other one.
      body = { ...(read.savings === undefined ? {} : { fromSavings: read.savings }), ...(name === null ? {} : { from }) },
      // Asked beside the words, so that somebody at a till waits for one answer and not for two.
      both = () => [api().scopedRest('money', '/v1/open', openSchema), ask(SPEND_WORDS, { id }, body)] as const;
    const gone = since();
    if (gone) return gone;
    let [opens, asked] = both(),
      words = await asked;
    // The first time it signs twice: that this wallet is theirs, and then the payment.
    if (!words.ok && words.code === 'personal_pay.not_your_wallet' && name !== null && connect) {
      const before = since();
      if (before) return before;
      const stands = await connect(from);
      if (!stands.ok) return no('next.not_connected', `${stands.detail ?? `${name} wasn’t connected.`} Nothing was sent.`);
      [opens, asked] = both();
      words = await asked;
    }
    // Without its words the wallet has signed nothing, so nobody has to wonder whether it went through.
    if (!words.ok) return isLost(words) && !handedIn.has(id) ? no('next.pay_unsigned', UNSIGNED) : refusalOf(words);
    const { spend, toSign, terms, savings } = words.data,
      [first] = toSign;
    // It was pressed before, and only the answer got lost. Or its time is over, and then it says so itself.
    if (!first || !terms) return spend;
    if (!equal(spend.amount, read.amount) || !equal(terms.ours, read.ours) || spend.payee !== read.payee || !read.fits(spend.agreed))
      return no('next.pay_differs', 'The prepared payment doesn’t match what you reviewed. Nothing was signed.');
    if ((read.savings === undefined) !== (savings === undefined) || !equal(spend.fromSavings ?? '0', read.savings ?? '0'))
      return no('next.pay_differs', 'The prepared payment takes a different amount from your savings. Nothing was signed.');
    // Whether our contract keeps the dollars until the shop is paid is part of what they said yes to.
    if ((read.straight === true) !== (terms.straight !== undefined))
      return no('next.pay_differs', 'The signature request isn’t what you reviewed. Nothing was signed.');
    if (!read.straight && read.partner !== undefined && read.partner.toLowerCase() !== terms.partner.toLowerCase())
      return no('next.pay_differs', 'The signature request pays someone else. Nothing was signed.');
    const wrong = await wrongSpend(toSign, {
      ...{ id, from, terms, amount: spend.amount, agreed: spend.agreed, waits: WAYS[spend.way].waits },
      savings: savings && { ...savings, amount: read.savings ?? '0' },
    });
    if (wrong) return no('next.pay_differs', wrong);
    const open = await opens,
      why = open.ok ? wardSays(open.data.ward, spend.amount) : null;
    if (why) return no('next.ward', why);
    const given: string[] = [];
    // One yes, and nothing is handed in before all of it is signed.
    for (const typedData of [first.typedData, ...(savings ? [savings.part, ...(savings.shares ? [savings.shares] : [])] : [])]) {
      const before = since();
      if (before) return before;
      const answer = await sign(
        { kind: 'typedData', typedData: walletTypedData(typedData as Parameters<typeof walletTypedData>[0]) },
        typedData.domain.chainId,
        undefined,
        left,
      );
      if (left?.aborted) return LEFT;
      if (answer.status === 'rejected') return no('next.wallet_rejected', 'Rejected in your wallet. Nothing was sent.');
      // Only a signature that was handed in can pay, and this page never had one. Whether the wallet made it doesn't matter to them.
      if (answer.status === 'failed' && answer.unanswered && !handedIn.has(id)) return no('next.pay_unsigned', UNANSWERED);
      if (answer.status !== 'signed')
        return no('next.wallet_failed', answer.status === 'failed' ? answer.message : 'Your wallet didn’t sign. Nothing was sent.');
      const after = since();
      if (after) return after;
      given.push(answer.signature);
    }
    if (userId.read() !== user) return OTHER;
    handedIn.add(id);
    const [signature, part, shares] = given,
      done = await ask(SPEND_SIGN, { id }, { signature, ...(savings && { savings: { part, ...(shares && { shares }) } }) });
    if (!done.ok) return isLost(done) ? spend : refusalOf(done);
    moved();
    return done.data;
  };
  return {
    /** Signs this payment and hands it in, unless it isn't exactly what they read. A refusal means that nothing left. What comes back says how far it is. */
    async sign(id: string, read: SpendRead, press: Press): Promise<Spend | Refused> {
      const { user, from } = press;
      if (user === null) return no('next.sign_in', 'Sign in first.');
      if (from === null)
        return shut?.read() ? otherWallet(shut.read()) : no('next.no_wallet', 'Open your wallet first. Nothing was signed.');
      const was = await alone(from, () => signOnce(id, read, { ...press, user, from }));
      return was === null ? no('next.busy', 'Your wallet is busy in another tab. Finish there first.') : was.done;
    },
    /** What became of it, and nothing else. */
    read: (id: string): Promise<ApiResult<Spend>> => ask(SPEND_READ, { id }),
  };
}
export type Spends = ReturnType<typeof createSpends>;
