/**
 * Closing the account. Our service looks everywhere before it says yes, and once more on the day: at the exchange for every wallet of theirs, at our own
 * books, and at whatever still runs for them. What it couldn't read keeps the account open.
 */
import { coinName } from '@intafaced/contracts/coin-name';
import {
  IDENTITY_ACCOUNT_CLOSURE_CHECK,
  type IDENTITY_ACCOUNT_CLOSURE_STATUS,
} from '@intafaced/contracts/identity-account-closure-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { ApiClient } from '../../../shared/api';
import { add } from '../../base/dec';
import type { Closing } from '../../plug/person';
import { mayHaveHappened, wordsOf } from './parts';

type Told = ProcedureOutput<typeof IDENTITY_ACCOUNT_CLOSURE_CHECK>;
type Now = ProcedureOutput<typeof IDENTITY_ACCOUNT_CLOSURE_STATUS>;

const n = (count: number, one: string, more: string): string => (count === 1 ? one : more.replace('#', String(count)));
/** What stands in the way, and the room it is settled in. */
const WAY: Readonly<Record<string, (count: number) => Omit<Closing['inTheWay'][number], 'id'>>> = {
  open_position: (c) => ({
    words: n(c, 'A trade is still open', '# trades are still open'),
    first: n(c, 'Close it first.', 'Close them first.'),
    to: 'home',
  }),
  open_order: (c) => ({
    words: n(c, 'An order still waits', '# orders still wait'),
    first: n(c, 'Take it back first.', 'Take them back first.'),
    to: 'home',
  }),
  running_plan: (c) => ({
    words: n(c, 'A plan still buys or sells for you', '# plans still buy or sell for you'),
    first: n(c, 'End it first.', 'End them first.'),
    to: 'home',
  }),
  wallet_not_kept: () => ({
    words: 'Only this account opens your wallet',
    first: 'Write down its key first. Then nothing in it can be lost.',
    to: 'wallet',
  }),
  balance_remaining: () => ({ words: 'Money is still in your account here', first: 'Take it out first.', to: 'money' }),
  open_loan: (c) => ({
    words: n(c, 'A loan is still open', '# loans are still open'),
    first: n(c, 'Pay it back first.', 'Pay them back first.'),
    to: null,
  }),
  earn_position: () => ({ words: 'Something still earns for you', first: 'End it first.', to: 'money' }),
  active_card: (c) => ({
    words: n(c, 'A card still works', '# cards still work'),
    first: n(c, 'End it first.', 'End them first.'),
    to: null,
  }),
  active_schedule: (c) => ({
    words: n(c, 'A payment is still planned', '# payments are still planned'),
    first: n(c, 'Take it back first.', 'Take them back first.'),
    to: null,
  }),
  pending_ramp: () => ({ words: 'Money is still on its way', first: 'It has to arrive first.', to: 'money' }),
  convert_hold: () => ({ words: 'A swap isn’t finished yet', first: 'It ends by itself in a moment.', to: null }),
  open_offer: (c) => ({
    words: n(c, 'An offer to other people is still up', '# offers to other people are still up'),
    first: n(c, 'Take it down first.', 'Take them down first.'),
    to: null,
  }),
  open_trade: (c) => ({
    words: n(c, 'A trade with somebody isn’t finished', '# trades with other people aren’t finished'),
    first: n(c, 'Finish it first.', 'Finish them first.'),
    to: null,
  }),
  open_dispute: () => ({ words: 'A dispute is still open', first: 'It has to be decided first.', to: null }),
  open_withdrawal_hold: () => ({ words: 'Money is still on its way out', first: 'It has to leave first.', to: 'money' }),
  open_screening_case: () => ({
    words: 'We are still looking at a payment',
    first: 'That has to end first. Support can say more.',
    to: null,
  }),
  open_deposit_hold: () => ({ words: 'Money is still on its way in', first: 'It has to arrive first.', to: 'money' }),
};
const OTHER: Omit<Closing['inTheWay'][number], 'id'> = { words: 'Something is still open', first: 'Support can say what it is.', to: null };
const whatOf = ({ code, count }: { code: string; count: number }): Closing['inTheWay'][number] => ({
  id: code,
  ...(Object.hasOwn(WAY, code) ? WAY[code]!(count) : OTHER),
});

/** The same coin at two places is one line with one sum, to the last digit. */
export function closingOf(told: Told, now: Now | null): Closing {
  const sums = new Map<string, string>();
  for (const { assetId, amount } of told.balances) {
    const coin = coinName(assetId);
    sums.set(coin, add(sums.get(coin) ?? '0', amount));
  }
  const last = now?.closure;
  return {
    inTheWay: told.blockers.map(whatOf),
    money: [...sums].map(([asset, amount]) => ({ asset, amount })),
    waitDays: told.waitDays ?? null,
    stopped: last?.status === 'blocked' ? { at: Date.parse(last.effectiveAt), why: last.blockers.map((one) => whatOf(one).words) } : null,
  };
}

export async function readClosing(api: ApiClient, now: Now | null): Promise<Closing | { no: string }> {
  const answer = await api.call(IDENTITY_ACCOUNT_CLOSURE_CHECK, undefined);
  if (answer.ok) return closingOf(answer.data, now);
  return {
    no: mayHaveHappened(answer)
      ? 'What is still open can’t be read right now, so it can’t be closed yet. Try again in a minute.'
      : wordsOf(answer),
  };
}
