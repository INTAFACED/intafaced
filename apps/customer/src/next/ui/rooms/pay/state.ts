/** What the one line of the Pay room understands, and what the room knows of a bill. */
import { useCallback, useRef, useState } from 'react';
import { broughtSays, walletOr } from '../../../base/brought.ts';
import { heard } from '../../../base/command/heard.ts';
import { cmp, isZero, plain } from '../../../base/dec.ts';
import { plainly } from '../../../base/command/number-read.ts';
import { readPay, type PayWay } from '../../../base/pay-said.ts';
import type { CardReport, PocketCard } from '../../../plug/rooms/card.ts';
import type { PayPart, ShopCode, TillBill } from '../../../plug/rooms/pay.ts';
import type { Pocket, SpendNow } from '../../../plug/spend.ts';
import type { PayAsked } from '../../pay/form.ts';
import { nameIn } from '../../pay/my-code.tsx';
import { fullDay } from '../../pay/words.ts';
import { cash } from '../../columns/figure.ts';
import { brief, canUse, fromMinor, useAsked } from '../family.tsx';
import { passIn, type PassShop } from './passes-in.ts';
import { invoiceIn } from './received-invoice.ts';

export type Meant =
  | { readonly is: 'nothing' }
  /** A person, a bill to share or an ask, as far as the line said it. */
  | { readonly is: 'people'; readonly asked: PayAsked; readonly way: PayWay }
  /** The beginning of a name, or a whole one. */
  | { readonly is: 'name'; readonly name: string }
  | { readonly is: 'address'; readonly to: string; readonly amount?: string }
  | { readonly is: 'bill'; readonly id: string }
  /** A shop's code. Who it pays isn't said here: its name is only what the code calls itself. */
  | { readonly is: 'shop'; readonly code: ShopCode | null }
  /** What somebody sells here, by its link: opened, it says what it is and what it costs. */
  | { readonly is: 'sale'; readonly code: string }
  /** A shop that takes nothing of ours and has passes, by its name, and the price at its till where the line said it. */
  | { readonly is: 'pass'; readonly shop: PassShop; readonly amount?: string }
  /** An account at a bank, read whole. */
  | { readonly is: 'bank'; readonly text: string }
  /** An invoice from elsewhere, with its lines. */
  | { readonly is: 'invoice'; readonly text: string }
  /** A sum that isn't in dollars. */
  | { readonly is: 'other money' }
  | { readonly is: 'unknown'; readonly why: string };
const SUM = String.raw`\$?\d[\d,]*(?:\.\d{1,2})?\$?`,
  NAME = String.raw`@?[A-Za-z_][A-Za-z0-9_]{0,31}`,
  /** "maya 40 dinner" and "40 maya": what somebody types who is in a hurry. */
  QUICK = new RegExp(`^(?<who>${NAME})\\s+(?<sum>${SUM})(?:\\s+(?:for\\s+)?(?<note>.{1,60}))?$`, 'iu'),
  /** The same two with a wallet address. Anything behind the sum but dollars isn't read. */
  ADDRESS = String.raw`(?<to>0x[a-f0-9]+)`,
  WORTH = String.raw`\$?(?<sum>(?:[1-9]\d{0,2}(?:,\d{3})+|0|[1-9]\d*)(?:\.\d{1,2})?)\$?(?:\s?(?:dollars?|usdc?))?`,
  SENDS = [String.raw`${ADDRESS}\s+${WORTH}`, String.raw`${WORTH}\s+(?:to\s+)?${ADDRESS}`].map(
    (x) => new RegExp(String.raw`^(?:(?:pay|send)\s+)?${x}$`, 'i'),
  ),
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

/**
 * "Paga 40 a maya" and "pay 40" name nobody called Paga or Pay: a word that says what to do is a name only with its @. In every language of the app, because
 * somebody types their own whichever one it is shown in.
 */
const DOES =
  /^(?:pay|send|give|transfer|ask|request|charge|split|share|(?:p[aá]g|env[ií]|m[aá]nd|c[oó]br|solic[ií]t)[aáo]r?(?:les?|me)?|transfi[eé]re(?:les?)?|transferir(?:les?)?|(?:p[ií]de|ped[ií]r?)(?:les?|me)?|divid[eií]r?|repart[eií]r?|bayar|kirim|minta|bagi)$/i;
const NOT_READ = 'Not recognized. Enter a name, wallet address or payment link.';
export function meantBy(text: string, engine: Pick<PayPart, 'identify'>, shops: readonly PassShop[] = []): Meant {
  // "paga 40 a maya": only what the reader of payments knows then, because any other word may be somebody's name.
  const typed = text.trim(),
    // "12,50" has one meaning only, and "1.000" stays as it is: then it isn't read.
    theirs = heard(typed).replace(/\d[\d.,]*\d/g, plainly),
    line = readPay(theirs) ? theirs : typed;
  if (!line) return { is: 'nothing' };
  const origin = typeof location === 'undefined' ? '' : location.origin,
    invoice = invoiceIn(line, origin);
  if (invoice) return { is: 'invoice', text: invoice };
  if (/^SPC\r?\n/.test(line)) return { is: 'unknown', why: 'This Swiss payment slip can’t be read. Enter its name, IBAN and total.' };
  // Somebody's own code or link: it says who they are, and pays nothing.
  const own = nameIn(line, origin);
  if (own) return { is: 'name', name: own };
  const pass = passIn(line, shops);
  if (pass) return { is: 'pass', ...pass };
  const sends = (SENDS[0]!.exec(line) ?? SENDS[1]!.exec(line))?.groups;
  if (sends) {
    const to = engine.identify(sends['to']!),
      amount = plain(sends['sum']!.replaceAll(',', ''));
    return to.kind === 'address' && !isZero(amount)
      ? { is: 'address', to: to.value, amount }
      : { is: 'unknown', why: (to.kind !== 'address' && to.why) || NOT_READ };
  }
  // Before anything is read as a name and a sum: "ID 014 1234567890" is an account, and not a payment to @id.
  const it = engine.identify(line);
  if (it.kind === 'bank') {
    const { account, bank } = it.account ?? { account: line, bank: '' };
    return { is: 'bank', text: `Account: ${account}${bank ? `\nBank code: ${bank}` : ''}` };
  }
  const quick = (QUICK.exec(line) ?? TURNED.exec(line))?.groups,
    g = quick && DOES.test(quick['who']!) ? undefined : quick;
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
    ['Merchant', code.name],
    ['Amount', code.amount && `${code.currency} ${code.amount}`],
    ['Shop adds', code.charge && ('percent' in code.charge ? `${code.charge.percent}%` : `${code.currency} ${code.charge.fixed}`)],
    ['Tip', code.asksTip ? 'You choose' : null],
    ['Recipient', code.recipient],
    ['Bill', code.bill],
    ['Pay by', code.until && fullDay(Date.parse(`${code.until}T12:00:00`))],
  ].filter((one): one is [string, string] => !!one[1]);
/** Money would leave the wallet for somebody. Asking and sharing a bill take nothing out of it. */
export const isSent = (one: Meant): boolean => one.is === 'name' || one.is === 'address' || (one.is === 'people' && one.way === 'pay');
/** The line's own words for what a press on it opens. */
export function opensAs({ way, asked }: Extract<Meant, { is: 'people' }>): string {
  const much = asked.amount ? ` ${brief(asked.amount)}` : '',
    names = (asked.names ?? []).map((x) => `@${x.replace(/^@/, '')}`),
    who = names.length > 2 ? `${names.length} people` : names.join(' and ');
  if (asked.link) return `Create a${much} link`;
  if (way === 'split') return `Split${much || ' a bill'}${who ? ` with ${who}` : ''}`;
  if (way === 'ask') return `Request${much || ' money'} from ${who}`;
  return `Pay ${who}${much}`;
}

// ---------------------------------------------------------------- a bill of a shop
/** Why this card can't pay this bill, as far as the card itself says so. Null: nothing speaks against it. */
export function cantPay(card: PocketCard, bill: TillBill): string | null {
  const amount = fromMinor(bill.minor);
  if (card.status !== 'active') return card.status === 'frozen' ? 'Frozen' : 'Inactive';
  if (card.onlyMerchant && card.onlyMerchant !== bill.shop) return `${card.onlyMerchant} only`;
  if (card.onlyCategory && card.onlyCategory !== bill.category) return 'Different merchant category';
  return cmp(amount, card.perAuthorizationLimit) > 0 ? `Limit ${brief(card.perAuthorizationLimit)} per purchase` : null;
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
  if (card.status === 'frozen') return 'Card frozen';
  if (card.status !== 'active') return 'Card inactive';
  const { has } = billRoom(card, report, null, false);
  if (has === null) return 'Available amount unknown';
  return `${canUse(has)} available`;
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
        fail('Payment unconfirmed. We’ll keep checking. Don’t pay another way until the result shows here.');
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
      ? { state: 'Bill unavailable', means: 'We’ll keep checking. Opening a bill doesn’t pay it.' }
      : { state: 'Loading bill', means: null };
  switch (bill.state) {
    case 'open':
      return bill.seller && !bill.mine ? { state: 'Your bill · Unpaid', means: null } : { state: 'Unpaid', means: null };
    case 'checking':
      return {
        state: 'Waiting for the card issuer',
        means:
          bill.mine && bill.heldMinor && bill.heldMinor !== '0'
            ? cash(fromMinor(bill.heldMinor)) + ' is still on hold in Spending. Don’t pay again.'
            : 'Don’t pay again until the result shows here.',
      };
    case 'paid':
      return {
        state: 'Paid',
        means:
          bill.mine && now.card && bill.cardId === now.card.id
            ? `${now.card.purpose?.trim() || 'Everyday'} •• ${now.card.panTail}. Merchant notified.`
            : bill.mine
              ? 'Merchant notified.'
              : 'Payment collected.',
      };
    case 'refunded':
      return {
        state: 'Refunded',
        means: bill.mine ? 'Full refund to your card.' : 'Full refund to the buyer.',
      };
    case 'partially_refunded':
      return { state: 'Partially refunded', means: bill.mine ? 'See the amount on your card.' : 'Part refunded to the buyer.' };
    case 'partially_paid':
      return {
        state: 'Partially collected',
        means: bill.mine ? 'See the amount on your card. Ask the merchant before you pay the rest.' : 'Part of the payment was collected.',
      };
    case 'declined':
      return { state: 'Card declined', means: 'No money was taken. See the reason on your card, then retry or use another card.' };
    case 'expired':
      return { state: 'Bill expired', means: 'No money was taken. Ask the merchant for a new bill.' };
    case 'review':
      return {
        state: 'Under review',
        means: 'The merchant requested a different amount. Don’t pay again until this is resolved.',
      };
  }
}

const POCKET: Record<Pocket, string> = { wallet: 'your wallet', spending: 'Spending', savings: 'Savings' };
/** Where it lies. A person is paid from the wallet, a card pays from Spending. What can't be read is named: the figure is without it. */
export function splitSays({
  parts,
  bills,
  promised,
  elsewhere,
  brought,
}: Pick<SpendNow, 'parts' | 'bills' | 'promised' | 'elsewhere' | 'brought'>): string {
  const wallet = walletOr(brought, POCKET.wallet),
    nameOf = (pocket: Pocket): string => (pocket === 'wallet' ? wallet : POCKET[pocket]),
    there = parts.filter((one) => one.amount !== null && !isZero(one.amount)),
    unread = parts.filter((one) => one.amount === null).map((one) => (one.pocket === 'wallet' && brought?.name) || POCKET[one.pocket]),
    other = broughtSays(brought, cash).join(', '),
    earns = there.find((one) => one.pocket === 'savings'),
    lies = earns
      ? there.length === 1
        ? 'All in Savings, withdrawn automatically when you pay.'
        : `${there.map((one) => (one === earns ? `${cash(one.amount)} in Savings, withdrawn automatically when you pay` : `${cash(one.amount)} in ${nameOf(one.pocket)}`)).join(' · ')}.`
      : there.length === 1
        ? `All in ${nameOf(there[0]!.pocket)}.`
        : there.map((one) => `${cash(one.amount)} in ${nameOf(one.pocket)}`).join(' · ') + (there.length ? '.' : ''),
    missing = unread.length ? `Not included: ${unread.join(' and ')}. Balance unavailable.` : '',
    // What is signed away or laid aside for bills is in none of the figures above, and whoever knows of it looks for it.
    signed = promised ? `${cash(promised)} more reserved for links and pending payments.` : '',
    beside = elsewhere ? `${cash(elsewhere)} more in ${wallet} is in other coins or on other networks and can’t be sent by name.` : '',
    aside = bills ? `${cash(bills.amount)} more is set aside for ${bills.many === 1 ? bills.name : `${bills.many} bills`}.` : '';
  return [lies || (missing || other ? '' : 'No balance yet.'), other && `${other}.`, missing, signed, beside, aside]
    .filter(Boolean)
    .join(' ');
}
