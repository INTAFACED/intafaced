/** What the one line of the Pay room understands, and what the room knows of a bill. */
import { useCallback, useRef, useState } from 'react';
import { cmp, isZero } from '../../../base/dec.ts';
import { readPay, type PayWay } from '../../../base/pay-said.ts';
import { limitSays } from '../../../base/spend-day.ts';
import type { CardReport, PocketCard } from '../../../plug/rooms/card.ts';
import type { PayPart, ShopCode, TillBill } from '../../../plug/rooms/pay.ts';
import type { Pocket, SpendNow } from '../../../plug/spend.ts';
import type { PayAsked } from '../../pay/form.ts';
import { nameIn } from '../../pay/my-code.tsx';
import { cash } from '../../columns/kit.tsx';
import { brief, canUse, fromMinor, useAsked } from '../family.tsx';

export type Meant =
  | { readonly is: 'nothing' }
  /** A person, a bill to share or an ask, as far as the line said it. */
  | { readonly is: 'people'; readonly asked: PayAsked; readonly way: PayWay }
  /** The beginning of a name, or a whole one. */
  | { readonly is: 'name'; readonly name: string }
  | { readonly is: 'address'; readonly to: string }
  | { readonly is: 'bill'; readonly id: string }
  /** A shop's code. Who it pays isn't said here: its name is only what the code calls itself. */
  | { readonly is: 'shop'; readonly code: ShopCode | null }
  /** What somebody sells here, by its link: opened, it says what it is and what it costs. */
  | { readonly is: 'sale'; readonly code: string }
  /** An account at a bank, read whole. */
  | { readonly is: 'bank' }
  /** A sum that isn't in dollars. */
  | { readonly is: 'other money' }
  | { readonly is: 'unknown'; readonly why: string };
const SUM = String.raw`\$?\d[\d,]*(?:\.\d{1,2})?\$?`,
  NAME = String.raw`@?[A-Za-z_][A-Za-z0-9_]{0,31}`,
  /** "maya 40 dinner" and "40 maya": what somebody types who is in a hurry. */
  QUICK = new RegExp(`^(?<who>${NAME})\\s+(?<sum>${SUM})(?:\\s+(?:for\\s+)?(?<note>.{1,60}))?$`, 'iu'),
  TURNED = new RegExp(`^(?<sum>${SUM})\\s+(?:to\\s+)?(?<who>${NAME})(?:\\s+(?:for\\s+)?(?<note>.{1,60}))?$`, 'iu');

/** An account at a bank while it is typed, or a part of one: a country and a long number. */
const HALF = /^(?:DE|GB|UK|US|ID)[: -]*\d(?:[\d -]*\d){5}/i;
/** Another money, a coin or a part of something behind the sum: then it is no sum in dollars, and nobody may read it as one. */
const UNITS = new Set(
    'k m mio million thousand percent euro euros pound pounds quid yen franc francs rupiah rp rupee rupees baht won yuan rmb peso pesos real reais lira rand krona kronor kr zloty dong ringgit dirham shekel cents cent satoshi sats gwei btc bitcoin eth ether ethereum sol solana xrp bnb doge hype usdt tether ada trx avax link ltc dot sui ton shares share contracts coins tokens gold silver'.split(
      ' ',
    ),
  ),
  // The codes that are English words as well stay words: "maya 40 for all" is a note.
  CODES = new Set(
    (Intl.supportedValuesOf?.('currency') ?? [])
      .map((x) => x.toLowerCase())
      .filter((x) => !['usd', 'all', 'try', 'top', 'cup'].includes(x)),
  ),
  isMoney = (note: string | undefined): boolean => {
    const first = /^[\p{L}%€£¥]+/u.exec(note ?? '')?.[0].toLowerCase();
    return !!first && (UNITS.has(first) || CODES.has(first) || /^[%€£¥]/.test(first));
  };

const NOT_READ = 'That is no name, no address, and no link we can pay.';
export function meantBy(text: string, engine: Pick<PayPart, 'identify'>): Meant {
  const line = text.trim();
  if (!line) return { is: 'nothing' };
  // Somebody's own code or link: it says who they are, and pays nothing.
  const own = nameIn(line, typeof location === 'undefined' ? '' : location.origin);
  if (own) return { is: 'name', name: own };
  // Before anything is read as a name and a sum: "ID 014 1234567890" is an account, and not a payment to @id.
  const it = engine.identify(line);
  if (it.kind === 'bank') return { is: 'bank' };
  const g = (QUICK.exec(line) ?? TURNED.exec(line))?.groups;
  if (HALF.test(line) || /^\$?0\d/.test(g?.['sum'] ?? '')) return { is: 'unknown', why: NOT_READ };
  if (g && isMoney(g['note'])) return { is: 'other money' };
  const said =
    readPay(line) ?? (g ? readPay(`pay ${g['who']} ${g['sum']!.replace(/\$$/, '')}${g['note'] ? ` for ${g['note']}` : ''}`) : null);
  if (said)
    return {
      is: 'people',
      way: said.way,
      asked: {
        way: said.way,
        names: said.names,
        me: said.me,
        ...(said.amount ? { amount: said.amount } : {}),
        ...(said.note ? { note: said.note } : {}),
        ...(said.every ? { every: said.every } : {}),
        ...(said.link ? { link: true } : {}),
      },
    };
  switch (it.kind) {
    case 'bill':
      return { is: 'bill', id: it.value };
    case 'address':
      return { is: 'address', to: it.value };
    case 'shop':
      return { is: 'shop', code: it.shop ?? null };
    case 'checkout':
      return { is: 'sale', code: it.value };
    case 'person':
      return { is: 'name', name: it.value.replace(/^@/, '').trim() };
    default:
      return { is: 'unknown', why: it.why ?? NOT_READ };
  }
}
/** What a shop's code claims, each with its name. None of it is checked, so it is never said without "the code says". */
export const codeSays = (code: ShopCode): readonly (readonly [string, string])[] =>
  [
    ['Shop', code.name],
    ['Amount', code.amount && `${code.currency} ${code.amount}`],
    ['Goes to', code.recipient],
  ].filter((one): one is [string, string] => !!one[1]);
/** Money would leave the wallet for somebody. Asking and sharing a bill take nothing out of it. */
export const isSent = (one: Meant): boolean => one.is === 'name' || one.is === 'address' || (one.is === 'people' && one.way === 'pay');
/** The line's own words for what a press on it opens. */
export function opensAs({ way, asked }: Extract<Meant, { is: 'people' }>): string {
  const much = asked.amount ? ` ${brief(asked.amount)}` : '',
    names = (asked.names ?? []).map((x) => `@${x.replace(/^@/, '')}`),
    who = names.length > 2 ? `${names.length} people` : names.join(' and ');
  if (asked.link) return `Make a link${much ? ` with${much}` : ''}`;
  if (way === 'split') return `Split${much || ' a bill'}${who ? ` with ${who}` : ''}`;
  if (way === 'ask') return `Ask ${who}${much ? ` for${much}` : ''}`;
  return `Pay ${who}${much}`;
}

// ---------------------------------------------------------------- a bill of a shop
/** Why this card can't pay this bill, as far as the card itself says so. Null: nothing speaks against it. */
export function cantPay(card: PocketCard, bill: TillBill): string | null {
  const amount = fromMinor(bill.minor);
  if (card.status !== 'active') return card.status === 'frozen' ? 'Frozen' : 'Not active';
  if (card.onlyMerchant && card.onlyMerchant !== bill.shop) return `Only for ${card.onlyMerchant}`;
  if (card.onlyCategory && card.onlyCategory !== bill.category) return 'Only for another kind of shop';
  return cmp(amount, card.perAuthorizationLimit) > 0 ? `Pays at most ${brief(card.perAuthorizationLimit)} at once` : null;
}
const OPEN_MS = 2_000,
  /** A paid one can still come back, in whole or in part. */ PAID_MS = 20_000;
/** Whether it can be paid: a refused one as well, for nothing was taken. */
export const canBePaid = (bill: TillBill): boolean => bill.state === 'open' || bill.state === 'declined';
/** Spending already excludes holds. The bank applies the card and account limits to that sum. */
export function billRoom(card: PocketCard | null, report: CardReport | null | undefined, amount: string | null, lost: boolean) {
  const spending = card && !lost ? (report?.spending ?? null) : null,
    has = spending === null ? null : card?.status !== 'active' || isZero(spending) ? '0' : (report?.available ?? null),
    lacks = amount !== null && has !== null && cmp(amount, has) > 0,
    limited = spending !== null && has !== null && cmp(has, spending) < 0;
  return { has, spending, lacks, needsMoney: lacks && !limited && card?.status === 'active', why: limited ? report?.why : null };
}
/** The shop sees the smaller of the money that is free and the card's allowance. */
export function shopSays(card: PocketCard, report: CardReport | undefined): string {
  if (card.status === 'frozen') return 'Your card is frozen.';
  if (card.status !== 'active') return 'Your card isn’t active.';
  const { has } = billRoom(card, report, null, false);
  if (has === null) return 'The amount this card can pay isn’t available right now.';
  return isZero(has) ? 'This card can pay $0.00 right now.' : `This card can pay up to ${canUse(has)} now.`;
}
export function useBill(engine: PayPart, id: string) {
  const [pace, sets] = useState<number | null>(OPEN_MS),
    look = useAsked(
      useCallback(async () => {
        const next = await engine.look(id);
        sets(['expired', 'refunded'].includes(next.state) ? null : canBePaid(next) || next.state === 'checking' ? OPEN_MS : PAID_MS);
        return next;
      }, [engine, id]),
      pace,
    ),
    cards = useAsked(
      useCallback(() => engine.card.list(), [engine]),
      30_000,
    ),
    bill = look.is,
    all = (cards.is ?? []).filter((x) => x.status !== 'closed'),
    [chosen, choose] = useState<string | null>(null),
    [pressed, press] = useState<string | null>(null),
    [busy, wait] = useState(false),
    [bad, fail] = useState<string | null>(null),
    once = useRef(false),
    // The card that was pressed stays the card of this bill, also when no answer came: another one would be a second payment.
    card =
      bill && !canBePaid(bill)
        ? bill.mine
          ? (all.find((x) => x.id === bill.cardId) ?? null)
          : null
        : (all.find(
            (x) => x.id === (bill?.state === 'declined' ? (pressed ?? chosen ?? bill.cardId) : (bill?.cardId ?? pressed ?? chosen)),
          ) ??
          (bill ? all.find((x) => cantPay(x, bill) === null) : undefined) ??
          all[0] ??
          null),
    cardId = card?.id ?? null,
    report = useAsked(
      useCallback(async (): Promise<CardReport | null> => (cardId ? engine.card.report(cardId) : null), [engine, cardId]),
      5_000,
    ),
    amount = bill ? fromMinor(bill.minor) : null,
    room = billRoom(card, report.is, amount, report.lost !== null),
    ready =
      !!bill &&
      canBePaid(bill) &&
      !(bill.seller && !bill.mine) &&
      !!card &&
      cantPay(card, bill) === null &&
      room.has !== null &&
      !room.lacks &&
      !busy;
  return {
    bill,
    amount,
    lost: look.lost !== null,
    cards: cards.is ? all : null,
    cardsLost: cards.lost !== null,
    card,
    choose,
    ...room,
    busy,
    pressed: pressed !== null,
    bad,
    ready,
    async pay() {
      if (!ready || !bill || !card || once.current) return;
      once.current = true;
      wait(true);
      fail(null);
      press(card.id);
      try {
        // A clear refusal ends this try, and only that lets another card pay.
        if ((await engine.confirm(bill, card.id)).state === 'declined') press(null);
      } catch {
        fail('No answer came yet. This page keeps asking what became of it, so don’t pay another way before it says so.');
      }
      await look.again();
      once.current = false;
      wait(false);
    },
  };
}
export type BillNow = ReturnType<typeof useBill>;
/** What stands under the sum of a bill, and what it means for whoever reads it. */
export function billSays(now: Pick<BillNow, 'bill' | 'card' | 'lost'>): { readonly state: string; readonly means: string | null } {
  const { bill } = now;
  if (!bill)
    return now.lost
      ? { state: 'This bill can’t be read right now', means: 'We keep asking. Nothing is paid by looking at it.' }
      : { state: 'Reading this bill', means: null };
  switch (bill.state) {
    case 'open':
      return bill.seller && !bill.mine ? { state: 'Your own bill, not paid yet', means: null } : { state: 'Not paid yet', means: null };
    case 'checking':
      return {
        state: 'Waiting for the card company',
        means:
          bill.mine && bill.heldMinor && bill.heldMinor !== '0'
            ? cash(fromMinor(bill.heldMinor)) + ' is still set aside in Spending. Don’t pay again.'
            : 'Don’t pay again until this page says what became of it.',
      };
    case 'paid':
      return {
        state: 'Paid',
        means:
          bill.mine && now.card && bill.cardId === now.card.id
            ? `With ${now.card.purpose?.trim() || 'Everyday'}, •• ${now.card.panTail}. The shop knows.`
            : bill.mine
              ? 'The shop knows.'
              : 'The payment was collected.',
      };
    case 'refunded':
      return {
        state: 'Paid, and all of it came back',
        means: bill.mine ? 'The shop gave it back to your card.' : 'The money went back to the buyer.',
      };
    case 'partially_refunded':
      return { state: 'Paid, and a part came back', means: bill.mine ? 'Your card shows how much.' : 'Part went back to the buyer.' };
    case 'partially_paid':
      return {
        state: 'The shop took a part of it',
        means: bill.mine ? 'Your card shows how much. Ask the shop before you pay the rest.' : 'Part of the payment was collected.',
      };
    case 'declined':
      return { state: 'The card was refused', means: 'Nothing was taken. Your card says why, and you can try again or with another card.' };
    case 'expired':
      return { state: 'This bill is over', means: 'Nothing was taken. Ask the shop for a new one.' };
    case 'review':
      return {
        state: 'Being looked at',
        means: 'The shop asked for another amount than this one. Don’t pay it again until that is settled.',
      };
  }
}
export const sumOfBill = (bill: TillBill): string => cash(fromMinor(bill.minor));

const POCKET: Record<Pocket, string> = { wallet: 'your wallet', spending: 'Spending', savings: 'Savings' };
/** Where it lies. A person is paid from the wallet, a card pays from Spending. What can't be read is named: the figure is without it. */
export function splitSays(
  { today, parts, bills, promised, elsewhere }: Pick<SpendNow, 'today' | 'parts' | 'bills' | 'promised' | 'elsewhere'>,
  /** Then nothing goes out, and what the limit would let go is no news. */
  frozen = false,
): string {
  const there = parts.filter((one) => one.amount !== null && !isZero(one.amount)),
    unread = parts.filter((one) => one.amount === null).map((one) => POCKET[one.pocket]),
    earns = there.find((one) => one.pocket === 'savings'),
    lies = earns
      ? there.length === 1
        ? 'All of it is earning, and comes back by itself when you pay.'
        : `${there.map((one) => (one === earns ? `${cash(one.amount)} earning, comes back by itself when you pay` : `${cash(one.amount)} in ${POCKET[one.pocket]}`)).join(' · ')}.`
      : there.length === 1
        ? `All of it is in ${POCKET[there[0]!.pocket]}.`
        : there.map((one, i) => `${cash(one.amount)} ${i ? '' : 'is '}in ${POCKET[one.pocket]}`).join(there.length > 2 ? ', ' : ' and ') +
          (there.length ? '.' : ''),
    missing = unread.length ? `It is without ${unread.join(' and ')}, which can’t be read right now.` : '',
    // What is signed away or laid aside for bills is in none of the figures above, and whoever knows of it looks for it.
    signed = promised ? `${cash(promised)} more is promised already, to links and payments that haven’t left yet.` : '',
    beside = elsewhere ? `${cash(elsewhere)} more in your wallet is another coin or on another network, so it can’t pay by name.` : '',
    aside = bills ? `${cash(bills.amount)} more is set aside for ${bills.many === 1 ? bills.name : `${bills.many} bills`}.` : '';
  const limit = today === undefined || frozen ? '' : limitSays(today, cash(today));
  return [limit, lies || (missing ? '' : 'Nothing is there yet.'), missing, signed, beside, aside].filter(Boolean).join(' ');
}
