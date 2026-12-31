/** What the one line of the Pay room understands, and what the room knows of a bill. */
import { useCallback, useRef, useState } from 'react';
import { cmp } from '../../../base/dec.ts';
import { readPay, type PayWay } from '../../../base/pay-said.ts';
import type { CardReport, PocketCard } from '../../../plug/rooms/card.ts';
import type { PayPart, ShopCode, TillBill } from '../../../plug/rooms/pay.ts';
import type { PayAsked } from '../../pay/form.ts';
import { cash } from '../../columns/kit.tsx';
import { brief, fromMinor, useAsked } from '../family.tsx';

export type Meant =
  | { readonly is: 'nothing' }
  /** A person, a bill to share or an ask, as far as the line said it. */
  | { readonly is: 'people'; readonly asked: PayAsked; readonly way: PayWay }
  /** The beginning of a name, or a whole one. */
  | { readonly is: 'name'; readonly name: string }
  | { readonly is: 'address'; readonly to: string }
  | { readonly is: 'bill'; readonly id: string }
  | { readonly is: 'shop'; readonly shop: ShopCode }
  /** A sum that isn't in dollars. */
  | { readonly is: 'other money' }
  | { readonly is: 'unknown' };
const SUM = String.raw`\$?\d[\d,]*(?:\.\d{1,2})?\$?`,
  NAME = String.raw`@?[\p{L}_][\p{L}\p{N}_]{0,31}`,
  /** "maya 40 dinner" and "40 maya": what somebody types who is in a hurry. */
  QUICK = new RegExp(`^(?<who>${NAME})\\s+(?<sum>${SUM})(?:\\s+(?:for\\s+)?(?<note>.{1,60}))?$`, 'iu'),
  TURNED = new RegExp(`^(?<sum>${SUM})\\s+(?:to\\s+)?(?<who>${NAME})(?:\\s+(?:for\\s+)?(?<note>.{1,60}))?$`, 'iu');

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

export function meantBy(text: string, engine: Pick<PayPart, 'identify'>): Meant {
  const line = text.trim();
  if (!line) return { is: 'nothing' };
  const g = (QUICK.exec(line) ?? TURNED.exec(line))?.groups;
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
  const it = engine.identify(line);
  switch (it.kind) {
    case 'bill':
      return { is: 'bill', id: it.value };
    case 'address':
      return { is: 'address', to: it.value };
    case 'shop':
      return it.shop ? { is: 'shop', shop: it.shop } : { is: 'unknown' };
    case 'person':
      return { is: 'name', name: it.value.replace(/^@/, '').trim() };
    default:
      return { is: 'unknown' };
  }
}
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
const OPEN_MS = 2_000;
export function useBill(engine: PayPart, id: string) {
  const [over, end] = useState<string | null>(null),
    look = useAsked(
      useCallback(async () => {
        const next = await engine.look(id);
        // What became of it stands: nothing is left to ask.
        if (['paid', 'declined', 'expired'].includes(next.state)) end(id);
        return next;
      }, [engine, id]),
      over === id ? null : OPEN_MS,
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
      all.find((x) => x.id === (bill?.cardId ?? pressed ?? chosen)) ??
      (bill ? all.find((x) => cantPay(x, bill) === null) : undefined) ??
      all[0] ??
      null,
    cardId = card?.id ?? null,
    report = useAsked(
      useCallback(async (): Promise<CardReport | null> => (cardId ? engine.card.report(cardId) : null), [engine, cardId]),
      5_000,
    ),
    amount = bill ? fromMinor(bill.minor) : null,
    has = report.is?.spending ?? null,
    lacks = amount !== null && has !== null && cmp(amount, has) > 0;
  return {
    bill,
    amount,
    lost: look.lost !== null,
    cards: cards.is ? all : null,
    cardsLost: cards.lost !== null,
    card,
    choose,
    has,
    lacks,
    busy,
    pressed: pressed !== null,
    bad,
    ready: !!bill && bill.state === 'open' && !!card && cantPay(card, bill) === null && !lacks && !busy,
    async pay() {
      if (!bill || !card || once.current) return;
      once.current = true;
      wait(true);
      fail(null);
      press(card.id);
      try {
        await engine.confirm(bill, card.id);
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
export function billSays(now: BillNow): { readonly state: string; readonly means: string | null } {
  const { bill } = now;
  if (!bill)
    return now.lost
      ? { state: 'This bill can’t be read right now', means: 'We keep asking. Nothing is paid by looking at it.' }
      : { state: 'Reading this bill', means: null };
  switch (bill.state) {
    case 'open':
      return bill.seller && !bill.mine ? { state: 'Your own bill, not paid yet', means: null } : { state: 'Not paid yet', means: null };
    case 'checking':
      return { state: 'Asking the card', means: 'Usually a few seconds. Don’t pay it another way until this page says what became of it.' };
    case 'paid':
      return {
        state: 'Paid',
        means: now.card ? `With ${now.card.purpose?.trim() || 'Everyday'}, •• ${now.card.panTail}. The shop knows.` : 'The shop knows.',
      };
    case 'declined':
      return { state: 'The card was refused', means: 'Nothing was taken. Your card says why.' };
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
