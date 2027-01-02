/** What a freeze stopped, what still runs and why, what the person has to decide, and what waits. It adds nothing up and guesses nothing: what couldn't be read is named. */
import { nearest } from '../../base/cents.ts';
import type { Dec, Known, Position } from '../../plug.ts';
import { clockTime } from '../../../shared/time.ts';
import { billTime, missedBill, sameMiss, wholeMinute, type BillLike } from '../../base/bill-goes.ts';
import { billGoes } from '../../base/bill-due.ts';
import { coverOf, unsureSays, type Cover } from '../../base/cover.ts';
import { price } from '../../base/format.ts';
import { stopNoun, stopNouns } from '../../base/stop-words.ts';
import type { AloneNow } from '../../plug/alone.ts';
import type { WalletOrder } from '../../plug/from-wallet.ts';
import type { Move, Place } from '../../plug/money.ts';
import type { PayAct, PayItem } from '../../plug/pay.ts';
import type { PaydayEdit, PaydayPlan } from '../../plug/payday.ts';
import type { BankHome } from '../../plug/rooms/bank.ts';
import type { UnderWay } from '../../plug/rooms/pay.ts';
import type { SavingsNow } from '../../plug/rooms/savings.ts';
import type { LeftStanding, Trader, Wallets } from '../../plug/person.ts';
import type { Account } from '../../plug/protected.ts';
import type { Room } from '../../base/house.ts';
import type { Page } from '../columns/trail.ts';
import { kindsOf, namedOf } from '../lab/alone/words.ts';
import { passkeyReach, running, stopsWith, toStop } from '../../base/protected-said.ts';
import { alarmed, isEmpty } from './kept/which.tsx';
import { EVERY, fullDay, short, sum, withOf } from '../pay/words.ts';
import { savedCents } from '../rooms/savings/words.ts';
import { div, isZero, plain } from '../../base/dec.ts';

/** How one that waits is stopped, with exactly what it is known by. */
export type Stop =
  | { readonly of: 'bill'; readonly edit: PaydayEdit }
  | { readonly of: 'bank'; readonly plan: string }
  | { readonly of: 'wallet'; readonly order: string }
  | { readonly of: 'paid'; readonly item: string; readonly what: Extract<PayAct, 'stop' | 'take back'> };
/** A bill that wasn't paid because of the freeze: exactly this one is paid or let go, to the account it was saved for. */
export interface Missed {
  readonly bill: Omit<Extract<PaydayEdit, { kind: 'bill' }>, 'action'>;
  /** Null: who gets it can't be read right now, so it can't be paid now. */ readonly to: string | null;
  /** The first larger bill to somebody still waits its day. */ readonly later: boolean;
}
export interface LeftLine {
  readonly id: string;
  readonly name: string;
  readonly more: string;
  readonly face: 'out' | 'clock' | 'alarm' | 'lock';
  /** Not there: it can't be stopped from here. */ readonly stop?: Stop;
  /** Only once the account is open. */ readonly missed?: Missed;
  /** The protected account that is stopped on the network right here: this device holds a key that can. */ readonly off?: string;
  /** The press that freezes ends this one too. */ readonly ends?: true;
  /** Where somebody sees it or acts on it. */ readonly at: { readonly room: Room; readonly part?: string };
  /** Exactly this one, over the account: it says what can still be done. Without it the room of `at` opens. */ readonly page?: Page;
}
export interface Left {
  /** What nobody can start any more, as far as it is offered here at all. */ readonly stopped: readonly string[];
  /** It goes on by itself, and why. */ readonly runs: readonly LeftLine[];
  /** Nothing happens with it until the person has said what. */ readonly decide: readonly LeftLine[];
  /** It waits because of the freeze. */ readonly waits: readonly LeftLine[];
  /** What nobody could read, so that a short list is never taken for all of it. */ readonly unread: readonly string[];
  /** Something is still being read. */ readonly loading: boolean;
}
/** Each: undefined where this isn't offered, so nothing of it can be left. */
export interface LeftFrom {
  readonly card?: Known<readonly { id: string; to: string; amount: Dec; since: string }[]> | undefined;
  readonly paid?: Known<readonly PayItem[]> | undefined;
  /** From their own wallet to a partner: a shop, a bill, a pass. */
  readonly underWay?: Known<readonly UnderWay[]> | undefined;
  readonly moves?: Known<readonly Move[]> | undefined;
  readonly bills?: Known<PaydayPlan> | undefined;
  readonly bank?: Known<Pick<BankHome, 'orders' | 'payees' | 'unavailable'>> | undefined;
  readonly standing?: Known<LeftStanding> | undefined;
  readonly trades?: Known<readonly Position[]> | undefined;
  readonly alone?: Known<AloneNow> | undefined;
  /** Of the wallet that is open. */ readonly orders?: Known<readonly WalletOrder[]> | undefined;
  readonly kept?: Known<readonly Account[]> | undefined;
  /** The one we made with them is in it. */ readonly wallets?: Known<Pick<Wallets, 'made'>> | undefined;
  /** What their wallet allowed at the exchange to trade without asking them each time. */
  readonly traders?: Known<readonly Pick<Trader, 'id' | 'ends'>[]> | undefined;
  readonly savings?: Known<Pick<SavingsNow, 'state' | 'savings'> & Partial<Pick<SavingsNow, 'canSignStop'>>> | undefined;
  /** What they borrowed on their coins, where they did. */
  readonly loan?: Known<Dec> | undefined;
}
const NAMES: Readonly<Record<keyof LeftFrom, string>> = {
  card: 'your card purchases',
  paid: 'your payments to people',
  underWay: 'your payments from your wallet',
  moves: 'your transfers',
  bills: 'your bills',
  bank: 'your bank payments',
  standing: 'open orders at the exchange',
  trades: 'your open trades',
  alone: 'automated trading',
  orders: 'the orders from your wallet',
  kept: 'your protected money',
  wallets: 'your wallet',
  traders: 'your trading permissions',
  savings: 'your savings',
  loan: 'your borrowed amount',
};
const LEAVES = ['withdraw', 'move', 'send'];
const [CARD, SAVINGS, BORROW, PAY, MONEY, HOME, LAB, ACTIVITY, KEYS] = [
  { room: 'more', part: 'card' },
  { room: 'more', part: 'savings' },
  { room: 'more', part: 'borrow' },
  { room: 'more', part: 'pay' },
  { room: 'money' },
  { room: 'home' },
  { room: 'lab' },
  { room: 'activity' },
  { room: 'account', part: 'keys' },
] as const satisfies readonly LeftLine['at'][];
/** A price or a size as the exchange has it, thousands apart and not rounded: "49,883", "0.01172". */
const exactly = (a: Dec): string => price(plain(a), plain(a));
const coinOf = (market: string): string => market.replace(/^.*:/, '').replace(/[-/].*$/, '');
/** More trades than this are said in one line, so that they don't push down what somebody has to decide. */
const EACH = 4;
/** What becomes of an open trade, from its stop. `bare`: a price can take all of it, or nobody could say that it can't. */
function tradeOf(p: Position, frozen: boolean): { readonly name: string; readonly more: string; readonly bare: boolean } {
  const coin = coinOf(p.market),
    worth = p.dollar && p.dollar !== 'USDC' ? '' : `, ${sum(nearest(p.value))} now`,
    name = `${exactly(p.size)} ${coin} ${p.side}${worth}`,
    cover = coverOf(p),
    way = p.side === 'long' ? 'falls' : 'rises',
    guard = stopNoun(p.side),
    says = {
      whole: () => `It stays open. Its ${guard} at ${exactly((cover as { at: Dec }).at)} lies at the exchange and still closes it.`,
      part: () => {
        const { at, bare } = cover as { at: Dec; bare: Dec };
        return `It stays open. Its ${guard} at ${exactly(at)} closes only a part, and ${exactly(bare)} ${coin} has none. You can close it.`;
      },
      late: () => `It stays open. It would be liquidated before its ${guard} at ${exactly((cover as { at: Dec }).at)}. You can close it.`,
      unsure: () => {
        // The server hands it over with the freeze (`applySelfFreeze`), and ends it where the exchange doesn't take it.
        if ((cover as Extract<Cover, { is: 'unsure' }>).why === 'server')
          return frozen
            ? `It stays open. Its ${guard} at ${exactly((cover as { at: Dec }).at)} isn’t confirmed at the exchange. You can close it.`
            : `It stays open. Its ${guard} at ${exactly((cover as { at: Dec }).at)} waits on our server. A freeze tries to move it to the exchange. If that fails, it ends and nothing closes the trade. You can close it.`;
        return `It stays open. Its ${guard} at ${exactly((cover as { at: Dec }).at)} lies at the exchange, but ${unsureSays(cover as Extract<Cover, { is: 'unsure' }>, guard)}. You can close it.`;
      },
      fired: () => `Its ${guard} was reached, and the exchange is closing it.`,
      none: () => `It stays open and has no ${guard}, so nothing closes it when the price ${way}. You can close it.`,
      unread: () => `It stays open. Whether its ${guard} still stands can’t be read right now. You can close it.`,
    } as const;
  return { name, more: says[cover.is](), bare: cover.is !== 'whole' && cover.is !== 'fired' };
}

/** What is true of a payment that has left, or may have. Null: it hasn't, or it is over. One that arrived stays here for as long as it isn't final: somebody who got in may have sent it a minute ago. */
function leftSays(x: Pick<PayItem, 'state' | 'ends' | 'settles'>, frozen: boolean): string | null {
  switch (x.state) {
    case 'on its way':
      return frozen ? 'Sent before you froze your account.' : 'Already sent.';
    case 'unsure':
      return 'It may already be sent. Unconfirmed.';
    case 'not there':
      return x.ends ? 'It never reached us. It can still go out for a few minutes.' : null;
    case 'stopping':
      return `You stopped it, and the network has to confirm that. ${x.settles ? `That usually takes ${x.settles === 1 ? 'a minute' : `${x.settles} minutes`}. ` : ''}Until then it can still go out.`;
    case 'arrived':
      return 'Already arrived.';
    case 'collecting':
      return 'It is being collected and can no longer be taken back.';
    case 'collected':
      return 'Already collected.';
    case 'going back':
      return 'Being returned to you.';
    default:
      return null;
  }
}

/** What can still become of a payment that a partner of ours makes. One that was signed and hasn't left is dropped while the account is frozen. */
function underWaySays({ state, until, straight }: UnderWay, frozen: boolean): string {
  if (straight)
    return straight.dollars === 'kept'
      ? 'Not paid. The shop’s money is with the partner in your name.'
      : straight.dollars === 'there'
        ? 'Sent straight to the partner that pays the shop. It hasn’t said yet whether the shop was paid.'
        : straight.backBy === null
          ? 'Not paid. The partner is sending it back to your wallet.'
          : `Not paid. The partner is sending it back to your wallet, by ${billTime(wholeMinute(straight.backBy))} at the latest.`;
  if (state === 'unclear') return 'We can’t tell right now whether it was sent or paid.';
  if (state === 'held')
    return until === null
      ? 'Sent from your wallet and being paid. If that fails, it returns to your wallet.'
      : `It has left your wallet and is being paid. If that fails, it returns to your wallet automatically, from ${billTime(until)}.`;
  return frozen ? 'You signed it. It may already be sent. If not, it needs your approval again.' : 'You signed it. It may already be sent.';
}

/**
 * Protected money lies on the network, which knows nothing of a freeze: only our own app stops. So somebody with a key of theirs is held by the limit and
 * the waits alone, and what a key asked for before goes on. `held`: the wallet we made asks our service before it signs, so a freeze holds that one.
 */
function keptOf(
  one: Account,
  { frozen, many, held }: { frozen: boolean; many: boolean; held: boolean },
): { readonly line: LeftLine; readonly asks: boolean }[] {
  const here = toStop(one) && stopsWith(one, false) !== null,
    at = { room: 'account', part: `kept:kept money:${one.address}` } as const,
    called = `Your protected money${many ? `, ${one.name ?? `${one.address.slice(0, 6)}…${one.address.slice(-4)}`}` : ''}`,
    ours = frozen ? 'Our app withdraws nothing from it now.' : 'Our app withdraws nothing from it then.',
    out: { line: LeftLine; asks: boolean }[] = [];
  if (alarmed(one))
    out.push({
      asks: true,
      line: {
        id: `kept asks ${one.address}`,
        face: 'alarm',
        name: 'Pending request on your protected money',
        more: 'A freeze doesn’t stop it, because it is pending on the network. Review it. Not you? Stop it there.',
        at,
        // What friends or the heir asked for can go on beside a stop, so it stands there before the press too.
        ...(!frozen && here && one.next?.by !== 'guardians' && !one.heir?.opens && { ends: true as const }),
        ...(frozen && here && one.everyday === null && one.restsUntil === null && { off: one.address }),
      },
    });
  // From a claim until it is settled nothing leaves by any key.
  if (one.restsUntil !== null || isEmpty(one)) return out;
  const given = running(one);
  if (given.length > 0)
    out.push({
      asks: true,
      line: {
        id: `kept gives ${one.address}`,
        face: 'alarm',
        name: given.length === 1 ? 'An allowance from your protected money' : `${given.length} allowances from your protected money`,
        more: `A freeze doesn’t stop ${given.length === 1 ? 'it' : 'them'}: its holder can withdraw what is left today without our app. Stop it on the network too.`,
        at,
        ...(here && (frozen ? { off: one.address } : { ends: true as const })),
      },
    });
  const most = one.everyday === null ? one.byMainKey.today : one.canTake,
    today = most === null ? 'up to your limit a day' : `up to ${sum(most)} today`;
  out.push(
    one.everyday === null
      ? {
          asks: false,
          line: {
            id: `kept ${one.address}`,
            face: 'lock',
            name: called,
            more: `${ours} ${
              one.key === 'wallet' || one.key === 'wallet, closed'
                ? held
                  ? 'If we made the wallet that owns it, that wallet is frozen too. If you connected it or exported its key, anyone with that key'
                  : 'Anyone with the passkey or key of the wallet that owns it'
                : 'Anyone with your main key'
            } can withdraw on the network without our app: your daily limit, and more after the wait unless you stop it.`,
            at,
          },
        }
      : {
          asks: true,
          line: {
            id: `kept ${one.address}`,
            face: 'alarm',
            name: called,
            more: held
              ? `${ours} The wallet we made for you is frozen too. But if you connected your everyday wallet or exported its key, anyone with that key can withdraw ${today} without our app. Stop it on the network too.`
              : `${ours} But anyone with the passkey or key of your everyday wallet can withdraw ${today} without our app. Stop it on the network too.`,
            at,
            ...(here && (frozen ? { off: one.address } : { ends: true as const })),
          },
        },
  );
  return out;
}

export function leftOf(from: LeftFrom, frozen: boolean, today = Date.now()): Left {
  const runs: LeftLine[] = [],
    waits: LeftLine[] = [],
    decide: LeftLine[] = [],
    unread = new Set<string>(),
    // A value that isn't fresh is shown, because what it names may still move, and it is named as unread as well.
    of = <T>(one: Known<T> | undefined): T | null => (one && 'value' in one ? one.value : null);
  for (const one of of(from.card) ?? [])
    runs.push({
      id: `card ${one.id}`,
      face: 'out',
      name: `${sum(one.amount)} at ${one.to}`,
      more: 'Already approved on your card. The shop can still collect it.',
      at: CARD,
    });
  for (const x of of(from.paid) ?? []) {
    // It fell due while the account was frozen. What somebody asked them for goes the other way than the money.
    if (x.heldBack && !x.final && x.way === (x.kind === 'ask' ? 'in' : 'out') && (x.state === 'not paid' || x.state === 'asked')) {
      decide.push({
        id: `paid ${x.id}`,
        face: 'alarm',
        name: `${short(x.amount)} to ${withOf(x)}${x.note ? ` · ${x.note}` : ''}`,
        more: x.heldFor
          ? 'Not paid: the wallet was disconnected. Leave it, or make a new payment. Nothing happens automatically.'
          : `Not paid: your account was frozen. ${frozen ? 'Once your account is open, pay it or leave it.' : 'Pay it now or leave it.'} Nothing happens automatically.`,
        at: PAY,
      });
      continue;
    }
    // What they asked somebody for brings money, and never takes any.
    if (x.way !== 'out' || x.cut || x.final || x.kind === 'ask' || x.kind === 'bill') continue;
    const to = x.kind === 'link' && !x.who ? 'whoever has your link' : withOf(x),
      name = `${short(x.amount)} to ${to}${x.every ? `, ${EVERY[x.every]}` : ''}${x.note ? ` · ${x.note}` : ''}`,
      id = `paid ${x.id}`,
      what = (['stop', 'take back'] as const).find((act) => x.may.includes(act)),
      next = x.each?.find((e) => e.state === 'planned')?.at ?? (x.state === 'planned' ? x.at : null),
      day = next === null ? '' : `${x.kind === 'repeat' ? 'Next on' : 'Set for'} ${fullDay(next)}. `;
    // Kept back by the freeze, whatever else is said of it.
    const kept = x.waits === 'frozen' && ['on its way', 'unsure', 'planned', 'runs', 'waits'].includes(x.state),
      left = kept ? null : leftSays(x, frozen);
    if (left) runs.push({ id, face: x.state === 'stopping' ? 'clock' : 'out', name, more: left, at: PAY });
    else if (frozen && (kept || x.state === 'planned' || x.state === 'runs' || x.state === 'waits'))
      waits.push({
        id,
        face: 'clock',
        name,
        more: `${day}${x.kind === 'link' ? 'It can’t be collected while your account is frozen.' : 'It isn’t sent while your account is frozen.'}`,
        at: PAY,
        ...(what && { stop: { of: 'paid', item: x.id, what } }),
      });
    // One time of a repeat can be on its way while the rest of it waits.
    if (x.kind === 'repeat' && x.state !== 'stopping')
      for (const one of x.each ?? []) {
        const says = one.waits || one.state === 'arrived' ? null : leftSays({ state: one.state, ends: null }, frozen);
        if (says)
          runs.push({
            id: `${id} ${one.at}`,
            face: 'out',
            name: `${short(x.amount)} to ${to}, of ${fullDay(one.at)}`,
            more: says,
            at: PAY,
          });
      }
  }
  // The bank lists some of them as well, under the same number. What the wallet signed says more, so it stands here alone.
  const walletPays = new Set<string>();
  for (const x of of(from.underWay) ?? []) {
    walletPays.add(x.id);
    runs.push({ id: `spend ${x.id}`, face: 'out', name: `${short(x.amount)} to ${x.payee}`, more: underWaySays(x, frozen), at: PAY });
  }
  const bank = of(from.bank),
    named = (payee: string | undefined): string | null => {
      const one = bank?.payees.find((p) => p.id === payee);
      return one ? `${one.name}, account ending ${one.tail}` : null;
    },
    ofBills = new Set<string>();
  /** One bill or transfer of a day, the same for both. */
  const dated = (b: { id: string; name: string; due: number; of: BillLike; stop: Stop | undefined; missed?: Missed | undefined }): void => {
    const it = { id: b.id, name: b.name, face: 'clock', at: MONEY } as const,
      goes = billGoes(b.of, today, frozen);
    if (goes.is === 'over') return;
    if (goes.is === 'sent') runs.push({ ...it, face: 'out', more: 'The bank already sent it.' });
    else if (goes.is === 'going') runs.push({ ...it, face: 'out', more: 'It may already be paid. The bank is checking.' });
    else if (goes.is === 'asks')
      decide.push({
        ...it,
        face: 'alarm',
        more: `Not paid on ${fullDay(b.due)}: your account was frozen. ${frozen ? 'Once your account is open, pay it or take the money back.' : 'Pay it now or take the money back.'} Nothing happens automatically.`,
        ...(!frozen && b.missed && { missed: b.missed }),
      });
    else if (!frozen) return;
    else if (goes.is === 'ending') waits.push({ ...it, more: 'It won’t be paid. The money stays reserved until you unfreeze.' });
    else
      waits.push({
        ...it,
        more:
          b.due > today
            ? `Set for ${fullDay(b.due)}. It isn’t paid while your account is frozen.`
            : `It was due on ${fullDay(b.due)}. It isn’t paid while your account is frozen.`,
        ...(b.stop && { stop: b.stop }),
      });
  };
  for (const b of of(from.bills)?.bills ?? []) {
    ofBills.add(b.id);
    if (walletPays.has(b.id)) continue;
    const order = bank?.orders.find((o) => o.id === b.id),
      to = named(order?.payee),
      { id, name, amount, dueAt } = b,
      goes = billGoes(b, today),
      missed = missedBill(b, b.bankRouted ? order?.payee : undefined);
    dated({
      id: `bill ${b.id}`,
      name: `${short(b.amount)} for ${b.name}${order?.monthly && !order.monthly.stopped ? ', every month' : ''}${to ? ` · to ${to}` : ''}`,
      due: Date.parse(b.dueAt),
      of: b,
      // One that goes through the bank is stopped there, by its plan.
      stop: !b.bankRouted
        ? { of: 'bill', edit: { kind: 'bill', action: 'cancel', id, name, amount, dueAt } }
        : order && { of: 'bank', plan: order.plan },
      missed: missed
        ? {
            bill: missed,
            to: !b.bankRouted ? name : !bank?.unavailable && sameMiss(b, order) ? to : null,
            later: goes.is === 'asks' && goes.later,
          }
        : undefined,
    });
  }
  // A bill that goes through the bank stands in both lists, under the same name.
  for (const o of bank?.orders ?? []) {
    if (ofBills.has(o.id) || walletPays.has(o.id)) continue;
    const often = o.cadence === 'once' ? '' : o.cadence === 'weekly' ? ', every week' : ', every month';
    dated({
      id: `bank ${o.id}`,
      name: `${short(div(o.debit, '100', 'half-up'))} to ${o.shop ?? named(o.payee) ?? 'a recipient we can’t name right now'}${often}${o.reference ? ` · ${o.reference}` : ''}`,
      due: Number(o.dueMs),
      of: o,
      stop: { of: 'bank', plan: o.plan },
    });
  }
  // A purchase, a bill and a bank transfer stand among the moves as well. A bill or a transfer that its own list has told is left out here by its id.
  // The bank numbers an approved purchase otherwise than a move of Spending, so where the card's own list is read, it has told all of them.
  const told = new Set([...ofBills, ...walletPays, ...(bank?.orders.map((o) => o.id) ?? [])].map((id) => `spent:bill:${id}`)),
    byCard = of(from.card) !== null;
  for (const m of of(from.moves) ?? [])
    if (
      LEAVES.includes(m.kind) &&
      !m.canStop &&
      (m.state === 'moving' || m.state === 'asking') &&
      !told.has(m.id) &&
      !(byCard && m.id.startsWith('spent:card:')) &&
      // Told above, from what the wallet signed.
      !(m.partner && of(from.underWay) !== null)
    )
      runs.push({ id: `move ${m.id}`, face: 'out', name: m.words, more: m.now.words, at: ACTIVITY });
  const at = of(from.standing);
  for (const s of at?.stops ?? [])
    decide.push({
      id: `stop ${s.id}`,
      face: 'alarm',
      name: `${coinOf(s.coin)} no longer has a ${stopNoun(s.holds)}`,
      more: `${exactly(s.size)} ${s.holds === 'coin' ? 'that you own' : s.holds}. Its ${stopNoun(s.holds)} at ${exactly(s.price)} ended with the freeze. ${s.holds === 'coin' ? (frozen ? 'To sell it, unfreeze your account.' : 'You can sell it.') : 'You can close it now.'}`,
      at: HOME,
    });
  for (const s of at?.keeps ?? [])
    runs.push({
      id: `keeps ${s.id}`,
      face: 'lock',
      name: `Your ${stopNoun('coin')} on ${coinOf(s.coin)} at ${exactly(s.price)}`,
      more: `Still active${frozen ? ', because you set it more than a day before the freeze' : ''}. At that price it sells up to ${exactly(s.size)} ${coinOf(s.coin)} into dollars in your own trading account, and nothing else. You can cancel it at any time.`,
      at: HOME,
      // The review that ends it, as "cancel my stop loss" in the search opens it. Without it the line led to Home, and no press there ends it.
      page: { k: 'sure', draft: { do: 'protect', market: s.market, stop: 'none', target: 'keep' } },
    });
  // One whose stop ended with the freeze stands above already.
  const ended = new Set(at?.stops.filter((x) => x.holds !== 'coin').map((x) => coinOf(x.coin))),
    held = (of(from.trades) ?? []).filter((p) => !ended.has(coinOf(p.market))),
    trades = held.map((p) => ({
      id: `${p.market} ${p.side}`,
      ...tradeOf(p, frozen),
      there: { at: HOME, page: { k: 'deal', market: p.market, id: null } } as const,
    })),
    calm = trades.filter((x) => !x.bare);
  for (const { id, name, more, bare, there } of trades)
    if (bare && frozen) decide.push({ id: `trade ${id}`, face: 'alarm', name, more, ...there });
    else if (bare || calm.length <= EACH) runs.push({ id: `trade ${id}`, face: bare ? 'alarm' : 'lock', name, more, ...there });
  if (calm.length > EACH)
    runs.push({
      id: 'trades',
      face: 'lock',
      name: `${calm.length} open trades, each with its ${stopNouns(held.filter((p) => !tradeOf(p, frozen).bare).map((p) => p.side))}`,
      more: 'They stay open. Their exit orders are held at the exchange and still work.',
      at: HOME,
    });
  // Once the account is open, an order that waits for its price is an order like any other.
  for (const o of frozen ? (at?.orders ?? []) : [])
    decide.push({
      id: `order ${o.id}`,
      face: 'alarm',
      name: `Your order to ${o.side} ${exactly(o.size)} ${coinOf(o.coin)} at ${exactly(o.price)} can still fill`,
      more: `It lies at the exchange. ${o.stopCannotFollow ? `What it opens would have no ${stopNoun(o.side === 'buy' ? 'long' : 'short')}. ` : ''}You can take it back.`,
      at: HOME,
    });
  // Our service refuses their orders. The exchange doesn't know of a freeze, and only the wallet can tell it. Ours for the stops lies with us.
  const keys = (of(from.traders) ?? []).filter((t) => t.id !== 'stops' && (t.ends === null || t.ends > today));
  if (keys.length) {
    const ends = keys.map((t) => t.ends),
      last = ends.includes(null) ? null : Math.max(...(ends as number[])),
      day = last === null ? '' : `${fullDay(last)}, ${clockTime(last)}`;
    (frozen ? decide : runs).push({
      id: 'traders',
      face: 'alarm',
      name: keys.length > 1 ? `${keys.length} trading permissions at the exchange` : 'A trading permission at the exchange',
      more: day
        ? `A freeze doesn’t end it there. Whoever holds the key can trade until ${day}, but not withdraw. Only your wallet can end it.`
        : 'A freeze doesn’t end it there. Whoever holds the key can trade until you end it, but not withdraw. Only your wallet can end it.',
      at: KEYS,
    });
  }
  const listedHere = new Set<string>();
  for (const o of frozen ? (of(from.orders) ?? []) : []) {
    const back = o.may.includes('rule out');
    // A repeated one and a stop are said below, by what they do. One that was called back is left only while somebody could still trade it.
    if (
      o.do === 'repeat' ||
      o.do === 'stop' ||
      !(back || (!o.final && ['getting ready', 'waits', 'unsure', 'not there'].includes(o.state)))
    )
      continue;
    listedHere.add(o.id.toLowerCase());
    const gives = o.gives.asset === 'USDC' ? `for ${sum(o.gives.amount)}` : exactly(o.gives.amount),
      what = `${o.side === 'buy' ? `buy ${o.coin} ${gives}` : `sell ${gives} ${o.coin}`}${o.price === null ? '' : ` at ${exactly(o.price)}`}`,
      out = o.state === 'waits' && !o.unsent,
      until = `until ${fullDay(o.ends)}, ${clockTime(o.ends)}. The proceeds go to your own wallet.`;
    decide.push({
      id: `wallet ${o.id}`,
      face: 'alarm',
      name: `Your order to ${what} ${back || out ? 'can' : 'may'} still trade`,
      more: back
        ? `It was ${o.turnedDown || o.state === 'refused' ? 'turned down' : 'called back'}, but whoever has it can still trade it ${until} Only your wallet can cancel it for certain. If we made that wallet, it does so once you unfreeze.`
        : out
          ? `Sent before the freeze. Its recipient can still fill it ${until}`
          : o.unsent
            ? `We don’t pass it on while your account is frozen. If it was sent before that, it can fill ${until}`
            : `We can’t tell right now whether it was sent. If it was, it can fill ${until}`,
      at: ACTIVITY,
      page: { k: 'fromwallet', id: o.id },
      ...(o.may.includes('stop') && { stop: { of: 'wallet', order: o.id } }),
    });
  }
  const now = of(from.alone);
  if (now && frozen) {
    for (const one of namedOf(now, [])) {
      const theirs = now.acts.some((x) => x.id === one.id && x.state === 'needs');
      (theirs ? decide : runs).push({
        id: `idea ${one.id}`,
        face: theirs ? 'alarm' : 'out',
        name: one.name,
        more: `It ${one.state}.${theirs ? ' Only your wallet can close it.' : ''}`,
        at: LAB,
      });
    }
    for (const one of kindsOf(now))
      if (one.kind === 'wallet')
        decide.push({
          id: one.kind,
          face: 'alarm',
          name: one.words,
          more: 'We send no further parts. Your wallet approved the full order, so only your wallet can end it for good.',
          at: LAB,
        });
      else if (one.kind === 'elsewhere')
        decide.push({
          id: one.kind,
          face: 'alarm',
          name: one.words,
          more: 'We can’t stop orders from another app. Your wallet can.',
          at: LAB,
        });
      else runs.push({ id: one.kind, face: 'out', name: one.words, more: `${one.state[0]!.toUpperCase()}${one.state.slice(1)}.`, at: LAB });
    // Those of another wallet of theirs have no name here, so they keep the line for all of them.
    const nameless = !now.priced?.length || now.priced.some((id) => !listedHere.has(id.toLowerCase()));
    for (const words of now.stays.filter((one) => one === PROTECTS || nameless))
      runs.push({
        id: words,
        face: 'out',
        name: words,
        more:
          words === PROTECTS
            ? 'Still active, because they only sell into dollars.'
            : 'One already sent can still fill until it expires. You can cancel it.',
        at: ACTIVITY,
      });
    for (const one of now.unread) unread.add(`${one[0]!.toLowerCase()}${one.slice(1)}`);
  }
  const own = from.kept ? of(from.kept) : null,
    made = of(from.wallets)?.made;
  if (made?.opens === 'passkey')
    runs.push({ id: 'wallet', face: 'lock', name: 'Your wallet', more: passkeyReach(frozen), at: { room: 'account' } });
  for (const one of own ?? [])
    for (const { line, asks } of keptOf(one, { frozen, many: own!.length > 1, held: made?.opens === 'sign-in' }))
      (asks && frozen ? decide : runs).push(line);
  // It keeps earning, and nothing of it moves by itself. The way back into their own wallet stays open to them, and what was on that way goes on.
  const saved = frozen ? of(from.savings) : null,
    worth = saved?.savings?.worth;
  if (worth !== undefined && !isZero(worth))
    runs.push({
      id: 'savings',
      face: 'lock',
      name: `${sum(savedCents(worth))} in savings`,
      more:
        saved!.state === 'stopping'
          ? `Savings are off.${saved!.canSignStop ? '' : ' No new deposits.'} Your balance returns to your wallet as soon as the pool can pay.`
          : `It stays yours and keeps earning. No automatic deposits or withdrawals.${saved!.state === 'on' || saved!.state === 'starting' ? ' Switch savings off to return it to your wallet.' : ''}`,
      at: SAVINGS,
    });
  const loan = of(from.loan);
  if (loan !== null)
    runs.push({
      id: 'loan',
      face: 'clock',
      name: `${short(loan)} you borrowed on your coins`,
      more: 'Interest keeps accruing. If the collateral falls far enough, the exchange can still liquidate part or all of it. You can repay at any time with dollars in your trading account. While your account is frozen, no coins can be sold to repay.',
      at: BORROW,
    });
  const all = Object.keys(NAMES) as (keyof LeftFrom)[];
  for (const key of all)
    if (
      from[key]?.is === 'unknown' ||
      from[key]?.is === 'old' ||
      (key === 'standing' && at?.unread) ||
      (key === 'savings' && saved && saved.state !== 'off' && !saved.savings)
    )
      unread.add(NAMES[key]);
  return {
    stopped: ['new trades', ...(from.card ? ['card purchases'] : []), ...(from.paid || from.bills ? ['payments'] : []), 'withdrawals'],
    runs,
    decide,
    waits,
    unread: [...unread],
    loading: all.some((key) => from[key]?.is === 'loading'),
  };
}
/** What they borrowed on their coins, which stands beside what lies in trading. While that isn't read, nobody can say whether they owe. Undefined: nothing. */
export function loanOf(places: Known<readonly Pick<Place, 'read' | 'stuck' | 'where'>[]>): Known<Dec> | undefined {
  if (!('value' in places)) return places.is === 'loading' ? { is: 'loading' } : { is: 'unknown', why: '' };
  const there = places.value.find((one) => one.where === 'trading');
  if (there?.read === 'unknown') return { is: 'unknown', why: '' };
  const owed = there?.stuck.find((one) => one.why === 'loan')?.amount;
  return owed === undefined ? undefined : { is: 'known', value: owed.replace(/^-/, ''), at: 0 };
}
/** As `live/alone/shape.ts` calls them. */
const PROTECTS = 'Stop losses that protect a coin in your wallet';
/** "your bills and your moves" */
export const listed = (all: readonly string[]): string =>
  all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
