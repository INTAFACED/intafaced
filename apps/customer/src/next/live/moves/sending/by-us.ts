/**
 * Dollars that leave the wallet we made without the network's own coin: the person signs the payment once, and our service hands it in and pays the network. It
 * is over ten minutes after it was made, so one that got stuck never leaves later. Its id is written down before anything is asked for, and the token takes its
 * number once, so whatever is pressed again or lost on the way is the same payment.
 */
import { outcomeSchema, paymentSchema, paymentToSignSchema, type Payment, type ToSign } from '@intafaced/personal-pay-contract';
import type { ZodType } from 'zod';
import type { SignRequest, SignResult } from '../../../../features/protocol/plain';
import { walletTypedData } from '../../../../features/trade/venue-api';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import type { Dec } from '../../../plug';
import type { Refusal } from '../../orders/words';
import { wrongWith } from '../../pay/may-sign';
import { refusalOf } from '../../pay/words';

export interface Handed {
  /** Of the payment, as People pay knows it. */
  readonly id: string;
  readonly owner: string;
  readonly to: string;
  readonly amount: Dec;
  readonly chainId: number;
  readonly token: string;
}
/** `there`: the network has it, by that transaction. `goes`: signed, and on its way. `over`: it never left, and nobody can hand it in any more. `open`: our service
 * has no signature for it, and one can still come. */
export type Standing =
  { readonly is: 'there'; readonly tx: string } | { readonly is: 'goes' | 'open' } | { readonly is: 'over'; readonly words?: string };
/** `lost`: it may be on its way. `no`: nothing left. */
export type HandedIn = Standing | { readonly is: 'lost' } | ({ readonly is: 'no' } & Pick<Refusal, 'refused' | 'words'>);
export interface ByUsDeps {
  readonly api: () => ApiClient;
  readonly sign: (request: SignRequest, chainId: number) => Promise<SignResult>;
  readonly wait?: (ms: number) => Promise<void>;
}

const WAITS_MS = [800, 2500];
/** So long a payment to an address can be taken, and so much the clock of this device may be off. */
const LASTS_MS = 10 * 60_000;
const OFF_MS = 5 * 60_000;
const no = (refused: string, words: string): HandedIn => ({ is: 'no', refused, words });
type Failed = Extract<ApiResult<unknown>, { ok: false }>;
const isLost = ({ reason }: Failed): boolean => reason === 'uncertain' || reason === 'unreachable' || reason === 'invalid_response';
const pause = (ms: number) => new Promise<void>((go) => setTimeout(go, ms));

function standing({ state, transaction }: Payment): Standing {
  if ((state === 'arrived' || state === 'paid') && transaction) return { is: 'there', tx: transaction.hash };
  if (state === 'missed' || state === 'stopped') return { is: 'over' };
  return { is: state === 'to_sign' ? 'open' : 'goes' };
}

export function byUs({ api, sign, wait = pause }: ByUsDeps) {
  const ask = <T>(schema: ZodType<T>, path: string, body?: unknown): Promise<ApiResult<T>> =>
    api().scopedRest('people-pay', path, schema, body === undefined ? { method: 'GET' } : { method: 'POST', body });
  /** The same words again are the same thing, so an answer that got lost is asked for again. */
  async function sure<T>(once: () => Promise<ApiResult<T>>): Promise<{ answer: ApiResult<T>; isAgain: boolean }> {
    let answer = await once();
    let isAgain = false;
    for (const ms of WAITS_MS) {
      if (answer.ok || !isLost(answer)) break;
      await wait(ms);
      answer = await once();
      isAgain = true;
    }
    return { answer, isAgain };
  }
  /** What is signed is held against what the person confirmed, whatever our service gave. */
  function wrong(one: Handed, payment: Payment, toSign: readonly ToSign[]): string | null {
    const until = Date.parse(payment.payBefore);
    if (payment.toAddress?.toLowerCase() !== one.to || until > Date.now() + LASTS_MS + OFF_MS)
      return 'What came back isn’t the payment you confirmed. Nothing was signed.';
    const { owner: from, chainId, token, amount, to } = one;
    return wrongWith(toSign, { from, chainId, token, amount, times: 1, to, when: [{ from: null, until }] });
  }

  async function pay(one: Handed): Promise<HandedIn> {
    const { id, to, amount } = one;
    const { answer: made } = await sure(() => ask(paymentToSignSchema, '/v1/sends', { id, to, amount, note: '' }));
    // Nothing is signed yet, so whatever is missing here, nothing left.
    if (!made.ok)
      return isLost(made)
        ? no('next.pay_away', 'The service that sends it can’t be reached right now. Nothing was sent. Try again in a moment.')
        : { is: 'no', ...refusalOf(made) };
    const { payment, toSign } = made.data;
    const [first] = toSign;
    if (first === undefined) return standing(payment);
    const why = wrong(one, payment, toSign);
    if (why !== null) return no('next.pay_differs', why);
    const { typedData } = first;
    const signed = await sign(
      { kind: 'typedData', typedData: walletTypedData(typedData as Parameters<typeof walletTypedData>[0]) },
      one.chainId,
    );
    if (signed.status === 'rejected') return no('next.wallet_rejected', 'You turned it down in your wallet. Nothing left.');
    if (signed.status !== 'signed')
      return no('next.wallet_failed', signed.status === 'failed' ? signed.message : 'Your wallet didn’t sign it. Nothing left.');
    const signatures = [{ id: first.id, signature: signed.signature }];
    const { answer, isAgain } = await sure(() => ask(paymentSchema, `/v1/payments/${id}/sign`, { signatures }));
    if (answer.ok) return standing(answer.data);
    // Only the service itself can say no to one whose first answer got lost, and only by a word of its own.
    if (isLost(answer) || (answer.status ?? 0) >= 500 || (isAgain && !answer.code?.startsWith('personal_pay.'))) return { is: 'lost' };
    return { is: 'no', ...refusalOf(answer) };
  }

  /** What became of it. Null: nobody can say now. `since`: when it was pressed. */
  async function became(id: string, since: number): Promise<Standing | null> {
    const now = await ask(outcomeSchema, `/v1/outcomes/${id}`);
    if (!now.ok) return null;
    const { answer, final, refused, what } = now.data;
    if (answer === 'not_paid') {
      // Signed and then turned down: the signature is gone, so it never goes.
      if (refused) return { is: 'over', words: refusalOf({ code: refused.code, message: refused.words }).words };
      // One that the service never heard of can't be signed any more either, once its time is over.
      return final || (what === null && Date.now() - since > LASTS_MS + OFF_MS) ? { is: 'over' } : { is: 'open' };
    }
    const its = await ask(paymentSchema, `/v1/payments/${id}`);
    return its.ok ? standing(its.data) : null;
  }
  return { pay, became };
}
export type ByUs = ReturnType<typeof byUs>;
