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
import { wardSays } from './limit-says';
import { wrongSpend } from './may-sign';
import { refusalOf } from './words';

export type SpendDeps = Pick<RoomDeps, 'api' | 'userId' | 'address' | 'sign' | 'alone' | 'moved'>;
export interface SpendRead {
  readonly amount: Dec;
  /** Our part of it. */
  readonly ours: Dec;
  /** Who is paid, as the page named them. */
  readonly payee: string;
  /** The wallet of whoever makes it, where the page was told. */
  readonly partner?: string | undefined;
  /** Whether the text that is signed says what the person read. */
  readonly fits: (agreed: string) => boolean;
}
type Call<T> = { readonly method: 'GET' | 'POST'; readonly path: string; readonly output: ZodType<T> };
const TRIES_MS = [800, 2_500];
const no = (refused: string, words: string): Refused => ({ refused, words });
const OTHER = no('next.other_account', 'You switched accounts. Nothing was sent.');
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

export function createSpends({ api, userId, address, sign, alone, moved }: SpendDeps, ask = asksPay(api)) {
  const signOnce = async (id: string, read: SpendRead, user: string, from: string): Promise<Spend | Refused> => {
    const words = await ask(SPEND_WORDS, { id });
    if (!words.ok) return refusalOf(words);
    const { spend, toSign, terms } = words.data,
      [first] = toSign;
    // It was pressed before, and only the answer got lost. Or its time is over, and then it says so itself.
    if (!first || !terms) return spend;
    if (!equal(spend.amount, read.amount) || !equal(terms.ours, read.ours) || spend.payee !== read.payee || !read.fits(spend.agreed))
      return no('next.pay_differs', 'What came back isn’t what you reviewed. Nothing was signed.');
    if (read.partner !== undefined && read.partner.toLowerCase() !== terms.partner.toLowerCase())
      return no('next.pay_differs', 'What has to be signed pays somebody else. Nothing was signed.');
    const wrong = await wrongSpend(toSign, {
      ...{ id, from, terms, amount: spend.amount, agreed: spend.agreed, waits: WAYS[spend.way].waits },
    });
    if (wrong) return no('next.pay_differs', wrong);
    const open = await api().scopedRest('money', '/v1/open', openSchema),
      why = open.ok ? wardSays(open.data.ward, spend.amount) : null;
    if (why) return no('next.ward', why);
    if (userId.read() !== user || address.read() !== from) return OTHER;
    const { typedData } = first,
      answer = await sign(
        { kind: 'typedData', typedData: walletTypedData(typedData as Parameters<typeof walletTypedData>[0]) },
        typedData.domain.chainId,
      );
    if (answer.status === 'rejected') return no('next.wallet_rejected', 'Declined in your wallet. Nothing was sent.');
    if (answer.status !== 'signed')
      return no('next.wallet_failed', answer.status === 'failed' ? answer.message : 'Your wallet didn’t sign. Nothing was sent.');
    if (userId.read() !== user) return OTHER;
    const done = await ask(SPEND_SIGN, { id }, { signature: answer.signature });
    if (!done.ok) return isLost(done) ? spend : refusalOf(done);
    moved();
    return done.data;
  };
  return {
    /** Signs this payment and hands it in, unless it isn't exactly what they read. A refusal means that nothing left. What comes back says how far it is. */
    async sign(id: string, read: SpendRead): Promise<Spend | Refused> {
      const [user, from] = [userId.read(), address.read()];
      if (user === null) return no('next.sign_in', 'Sign in first.');
      if (from === null) return no('next.no_wallet', 'Open your wallet first. Nothing was signed.');
      const was = await alone(from, () => signOnce(id, read, user, from));
      return was === null ? no('next.busy', 'Your wallet is busy in another tab. Finish there first.') : was.done;
    },
    /** What became of it, and nothing else. */
    read: (id: string): Promise<ApiResult<Spend>> => ask(SPEND_READ, { id }),
  };
}
export type Spends = ReturnType<typeof createSpends>;
