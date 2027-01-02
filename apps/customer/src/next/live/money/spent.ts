/** What somebody paid from Spending by card, as a bill or by bank, and what came in there by bank: one payment, one line, however far it is. */
import type { SpendingRow } from '@intafaced/contracts/bank-spending-procedures';
import { coinName } from '@intafaced/contracts/coin-name';
import { add, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import { dayDate } from '../../../shared/time';
import type { Move, MoveStep } from '../../plug/money';
import { perObject } from '../store';
import type { Leg, Moved } from './moved';

/** Cents as the bank counts them, written with their point: "-450" is "-4.50". */
const written = (cents: string): string => {
  const [sign, size] = cents.startsWith('-') ? ['-', cents.slice(1)] : ['', cents];
  const whole = size.padStart(3, '0');
  return `${sign}${whole.slice(0, -2)}.${whole.slice(-2)}`;
};
const inUnits = (cents: string): Scaled => dec(written(cents)) ?? ZERO;
type Stage = SpendingRow['stage'];
const ON_ITS_WAY: ReadonlySet<Stage> = new Set(['held', 'set_aside', 'on_way', 'review']);
const comesIn = ({ kind }: SpendingRow): boolean => kind === 'arrival' || kind === 'sale';
/** The bank that sent it asks for it back, or it is a sale that is given back, and it is still in Spending. */
const isAskedBack = ({ kind, stage, gone }: SpendingRow): boolean =>
  (kind === 'arrival' && stage === 'review' && gone !== '0') || (kind === 'sale' && stage === 'held');

/**
 * Our part of so much of a payment to a shop, up to a cent. What the shop gives back takes the same share of it along, but not what it gives for a first
 * bill: of that bill we keep all of our part.
 */
function oursIn({ ours, cents, firstBack }: SpendingRow, left: bigint): Scaled {
  const of = left + BigInt(firstBack ?? '0');
  return ours && of > 0n ? inUnits(String((BigInt(ours) * of + BigInt(cents) - 1n) / BigInt(cents))) : ZERO;
}

interface Told {
  readonly row: SpendingRow;
  readonly who: string;
  readonly asset: string;
  /** What it is about, and what of it came back, both as they are read. */
  readonly sum: string;
  readonly back: string;
  /** The day it is to go, where the bank says one. */
  readonly due: string | null;
  /** What left Spending or waits there to leave. */
  readonly taken: Scaled;
}
const toldOf = perObject((row: SpendingRow): Told => {
  const asset = coinName(row.asset);
  const said = (cents: string) => `$${written(cents)}${asset === 'USDC' ? '' : ` ${asset}`}`;
  return {
    row,
    who: row.name ?? (row.kind === 'card' || row.kind === 'shop' ? 'a shop' : 'somebody'),
    asset,
    sum: said(row.cents),
    due: row.dueMs && row.kind !== 'shop' ? dayDate(Number(row.dueMs)) : null,
    back: said(String(BigInt(row.cents) - BigInt(row.gone) - BigInt(row.waits))),
    taken: add(inUnits(row.gone), inUnits(row.waits)),
  };
});

function wordsOf({ row, who, sum, due }: Told): string {
  if (row.kind === 'sale') return row.stage === 'returned' ? `${sum} from a sale was given back` : 'A sale by card';
  if (row.kind === 'arrival')
    return row.stage === 'paid' || isAskedBack(row)
      ? 'Received by bank'
      : row.stage === 'returned'
        ? `${sum} by bank was taken back`
        : 'A payment by bank is being checked';
  const said: Partial<Record<Stage, string>> = {
    set_aside: `Set aside for ${who}${due ? `, due ${due}` : ''}`,
    paid: `Paid ${who}`,
    partly_returned: `Paid ${who}`,
    returned: row.undone ? `${sum} for ${who} came back` : `${sum} came back from ${who}`,
    released: `${sum} wasn’t taken by ${who}`,
    cancelled: `${sum} for ${who} was called off`,
  };
  return said[row.stage] ?? `Payment to ${who}`;
}
const HOW = {
  card: 'By card',
  bill: 'A bill, from Spending',
  bank: 'By bank transfer',
  shop: 'Paid at the shop by QRIS',
  arrival: 'Into Spending',
  sale: 'Into Spending',
} as const;
/** It came back, and the shop gave nothing back. */
const UNDONE = {
  elsewhere: 'you paid another way, so it came back',
  unpaid: 'the shop couldn’t be paid, so it came back',
} as const;
function moreOf({ row, back }: Told): string {
  if (row.kind === 'sale')
    return [row.name && `At ${row.name}`, row.stage === 'held' && 'it is going back to who paid'].filter(Boolean).join(', ') || HOW.sale;
  if (isAskedBack(row)) return 'Into Spending. The sending bank has asked for it back';
  const shop = row.kind === 'shop';
  const has = row.stage === 'paid' || row.stage === 'partly_returned' || (row.stage === 'returned' && !row.undone);
  const also: Partial<Record<Stage, string>> = {
    held: 'held until the shop takes it',
    set_aside: 'not sent yet',
    partly_returned: shop ? `the shop gave back ${back}` : `${back} came back`,
    ...(shop ? { returned: row.undone ? UNDONE[row.undone] : 'and the shop gave it back', on_way: 'the payment is being checked' } : {}),
    released: 'it is free again',
    cancelled: 'it is free again',
    review: shop ? 'the payment is being checked' : 'the bank is looking into it',
  };
  return [shop && !has ? 'At the shop by QRIS' : HOW[row.kind], row.reference && `reference ${row.reference}`, also[row.stage]]
    .filter(Boolean)
    .join(', ');
}

/** Its amount is what the payment takes. A leg has only what left already: what is held or set aside still stands in Spending's balance. */
export const spentOf = perObject((row: SpendingRow): Moved => {
  const one = lineOf(row);
  return { ...one, row: { spent: spentMove(one, row) } };
});
function lineOf(row: SpendingRow): Moved {
  const told = toldOf(row);
  const left = sub(ZERO, inUnits(row.gone));
  const ours = oursIn(row, BigInt(row.gone));
  const legs: Leg[] = left === ZERO ? [] : [{ where: 'spending', asset: told.asset, amount: left }];
  const isIn = comesIn(row);
  return {
    id: `spent:${row.id}`,
    at: Number(row.atMs),
    kind: isIn ? 'in' : 'out',
    what: isIn ? 'deposit' : 'withdrawal',
    state:
      ON_ITS_WAY.has(row.stage) && !isAskedBack(row)
        ? 'on its way'
        : row.stage === 'released' || row.stage === 'cancelled' || (row.kind === 'arrival' && row.stage === 'returned')
          ? 'failed'
          : 'done',
    words: wordsOf(told),
    more: moreOf(told),
    market: null,
    asset: told.asset,
    amount: told.taken === ZERO ? null : str(sub(ZERO, told.taken)),
    where: 'spending',
    legs,
    fee: ours === ZERO ? null : { where: 'spending', asset: told.asset, amount: ours },
    closed: ZERO,
    funding: ZERO,
    to: null,
    other: null,
    ...(isIn ? {} : { name: told.who }),
  };
}

const done = (words: string, at?: number): MoveStep => ({ words, at: at ?? null, state: 'done' });
const upper = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
const next = (words: string): MoveStep => ({ words, at: null, state: 'now' });
/** It waits for its day, so nothing of it happens now. */
const waits = (words: string, due: string | null): MoveStep => ({ words, at: null, state: 'next', ...(due ? { due } : {}) });
/** The same as the screens tell one move. No network and no address is in it. */
function spentMove(one: Moved, row: SpendingRow): Move {
  const told = toldOf(row);
  const { who, back, taken, due } = told;
  const isIn = comesIn(row);
  const isSale = row.kind === 'sale';
  const isShop = row.kind === 'shop';
  const paid = done(isShop ? HOW.shop : 'Paid');
  const began = done(isSale ? 'Paid by card' : isIn ? 'Seen by the bank' : row.kind === 'card' ? 'Approved' : 'Set aside', one.at);
  const by: Record<Stage, readonly [Move['state'], Move['now']['where'], string, readonly MoveStep[]]> = {
    held: isSale
      ? [
          'arrived',
          'spending',
          'In Spending, being returned to the payer',
          [began, done('Reached Spending', one.at), next('Goes back to who paid')],
        ]
      : ['moving', 'spending', 'Held in Spending until the shop takes or releases it', [began, next(`${who} takes it`)]],
    // Not "until its day": a frozen account or a limit can hold it back past that.
    set_aside: [
      'moving',
      'spending',
      `Set aside, ${due ? `due ${due}` : 'not sent yet'}`,
      [began, isShop ? next(`It goes to ${who}`) : waits(`It goes to ${who}`, due)],
    ],
    on_way: [
      'moving',
      'on its way',
      isShop ? 'The payment is being checked. Don’t pay it again' : `The bank is sending it to ${who}`,
      [began, next(`Reaches ${who}`)],
    ],
    paid: isIn
      ? ['arrived', 'spending', 'In Spending', [began, done('Reached Spending', one.at)]]
      : ['arrived', 'outside', `${who} has it`, [began, paid]],
    partly_returned: [
      'arrived',
      'outside',
      `${back} of it is back`,
      [began, paid, done(isShop ? `The shop gave back ${back}` : `${back} came back`)],
    ],
    returned: isSale
      ? ['came back', 'outside', 'You gave it back to who paid', [began, done('Reached Spending', one.at), done('Given back')]]
      : isIn
        ? ['came back', 'outside', 'The bank it came from took it back', [began, done('Taken back')]]
        : [
            'came back',
            'spending',
            row.undone ? upper(UNDONE[row.undone]) : 'All of it is back',
            [
              began,
              ...(row.undone === 'unpaid' ? [] : [paid]),
              done(row.undone ? upper(UNDONE[row.undone]) : isShop ? 'The shop gave it back' : 'Came back'),
            ],
          ],
    released: ['came back', 'spending', 'It never left Spending', [began, done('Free again')]],
    cancelled: ['stopped', 'spending', 'Canceled. It never left Spending', [began, done('Canceled')]],
    review: isAskedBack(row)
      ? ['arrived', 'spending', 'In Spending. The sending bank has asked for it back', [began, done('Reached Spending', one.at)]]
      : isShop
        ? ['asking', 'not known', 'The payment is being checked. Don’t pay it again', [began, next('The shop’s partner answers')]]
        : ['asking', 'not known', 'The bank is looking into it', [began, next('The bank answers')]],
  };
  const [state, where, words, steps] = by[row.stage];
  const amount = str(row.stage === 'partly_returned' ? taken : inUnits(row.cents));
  return {
    id: one.id,
    kind: isIn ? 'receive' : 'send',
    words: one.words,
    asset: one.asset,
    amount,
    fee: str(oursIn(row, BigInt(row.gone) + BigInt(row.waits))),
    arrives: (row.kind === 'bank' || isShop) && row.currency !== 'USD' ? null : amount,
    ...((row.kind === 'bank' || isShop) && row.currency && row.minor ? { bankDelivery: { currency: row.currency, minor: row.minor } } : {}),
    from: isIn ? { where: 'outside', address: null, name: isSale ? 'somebody’s card' : 'a bank transfer' } : { where: 'spending' },
    to: isIn ? { where: 'spending' } : { where: 'outside', address: null, name: who },
    startedAt: one.at,
    endedAt: state === 'moving' || state === 'asking' ? null : one.at,
    state,
    late: false,
    ...(row.stage === 'returned' ? { returned: row.undone ? ('undone' as const) : (true as const) } : {}),
    ...(row.waits === '0' ? {} : { waits: str(inUnits(row.waits)) }),
    now: { where, words: `${words}.` },
    steps,
    expected: null,
    needs: null,
    problem: state === 'came back' ? `${words}.` : null,
    canStop: false,
    proof: row.reference ? { words: 'Reference', value: row.reference, link: null } : null,
  };
}
