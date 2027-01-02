/** What the Card room knows: their cards, what the one that is open can pay with now, and what was bought with it. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cmp, isZero } from '../../../base/dec.ts';
import type { Dec } from '../../../plug.ts';
import type { CardNotice, CardPart, CardReport, CardSettings, PocketCard } from '../../../plug/rooms/card.ts';
import { dayIn } from '../../../../shared/time.ts';
import { cash } from '../../columns/figure.ts';
import { canUse, fromMinor, useAsked, useOne } from '../family.tsx';

export const nameOf = (card: PocketCard): string => card.purpose?.trim() || 'Everyday';
export const isOpen = (card: PocketCard): boolean => card.status !== 'closed';

/** One purchase, told from the newest thing that is known of it. */
export interface Bought {
  readonly id: string;
  readonly shop: string;
  readonly at: number;
  readonly state: CardNotice['state'];
  /** What it comes to now. Of a refused one: what was asked. */
  readonly amount: Dec;
  /** What of it came back, while the rest stays with the shop. */
  readonly cameBack: Dec | null;
  readonly paidThenReturned: boolean;
  readonly says: string;
  readonly repair: CardNotice['repair'];
  /** Until when they can ask for it back. Null: nobody said so, or it is over. */
  readonly until: number | null;
}
const WORDS: Record<CardNotice['state'], string> = {
  approved: 'Pending',
  collected: '',
  refused: 'Declined',
  returned: 'Refunded',
  released: 'Canceled, no charge',
  checking: 'Unconfirmed',
  review: 'Under review',
  disputed: 'Disputed',
  won: 'Dispute won',
  lost: 'Dispute lost',
};
export const stateWords = (one: Bought): string =>
  one.cameBack && one.state === 'collected' ? `${cash(one.cameBack)} refunded` : WORDS[one.state];
const COUNTS: ReadonlySet<CardNotice['state']> = new Set(['approved', 'collected', 'review', 'disputed', 'lost']);
/** Whether money of theirs is with the shop, or on its way there. */
export const counts = (one: Bought): boolean => COUNTS.has(one.state) && !isZero(one.amount);

/** One line for each purchase. The notices come newest first, and that order counts: two of them can carry the same millisecond. A line stands where it was bought and says what became of it. */
export function boughtOf(notices: readonly CardNotice[]): readonly Bought[] {
  const all = new Map<string, { now: CardNotice; first: CardNotice; shop: string | null }>();
  for (const one of notices) {
    const was = all.get(one.purchase);
    // Set again, so that it stands where its first notice does.
    all.delete(one.purchase);
    all.set(one.purchase, { now: was?.now ?? one, first: one, shop: was?.shop ?? one.merchant });
  }
  return [...all.values()].map(({ now: one, first, shop }) => {
    const with_ = BigInt(one.held) + BigInt(one.charged) - BigInt(one.returned),
      until = Number(one.deadline),
      // Where only a part came back, or was let go, the rest is still a purchase.
      state =
        one.state === 'released' && one.held !== '0'
          ? 'approved'
          : (one.state === 'returned' || one.state === 'released') && with_ > 0n
            ? 'collected'
            : one.state,
      cameBack = one.returned === '0' ? null : fromMinor(one.returned);
    return {
      id: one.purchase,
      shop: shop ?? 'Unknown merchant',
      at: Number(first.at),
      state,
      amount: fromMinor(COUNTS.has(state) && (with_ > 0n || state === 'review') ? with_.toString() : one.minor),
      cameBack,
      paidThenReturned: state === 'returned' && cameBack !== null && one.charged === one.returned,
      says:
        one.kind === 'released' && one.held !== '0'
          ? cash(fromMinor(one.held)) + ' is still on hold for the merchant.'
          : cameBack && state === 'collected'
            ? `${cash(cameBack)} refunded to Spending. The merchant kept the rest.`
            : state !== one.state && one.state === 'released'
              ? 'The merchant charged less than the hold. The rest is available again.'
              : one.description,
      repair: one.repair,
      until: until > Date.now() && state === 'collected' ? until : null,
    };
  });
}
/** How many of the newest notices come at once. As many as that, and older ones can be missing. */
const NOTICES = 50;
/** From when on every purchase is known. Null: from the first one. */
export const knownSince = (notices: readonly CardNotice[]): number | null =>
  notices.length < NOTICES ? null : Number(notices[notices.length - 1]!.at);
export interface Day {
  readonly key: string;
  readonly at: number;
  readonly amount: Dec;
}
const DAY = 86_400_000;
const firstDay = (since: number | null): string => (since === null ? '' : dayIn(since + DAY));
/** The last days, today last. A day that isn't known in full isn't among them. */
export function daysOf(all: readonly Bought[], many: number, since: number | null, now = Date.now()): readonly Day[] {
  const from = firstDay(since);
  return Array.from({ length: many }, (_, i) => {
    const at = now - (many - 1 - i) * DAY,
      key = dayIn(at);
    return { key, at, amount: sumOf(all.filter((one) => dayIn(one.at) === key)) };
  }).filter((day) => day.key >= from);
}
/** What the last days came to. Null: not all of them are known. */
export function spentIn(all: readonly Bought[], days: number, since: number | null, now = Date.now()): Dec | null {
  const from = dayIn(now - (days - 1) * DAY);
  return from < firstDay(since) ? null : sumOf(all.filter((one) => dayIn(one.at) >= from));
}
export interface Place {
  readonly shop: string;
  readonly amount: Dec;
  readonly times: number;
}
/** The shops, the one that got the most first. */
export function placesOf(all: readonly Bought[]): readonly Place[] {
  const by = new Map<string, Bought[]>();
  for (const one of all) if (counts(one)) by.set(one.shop, [...(by.get(one.shop) ?? []), one]);
  return [...by].map(([shop, its]) => ({ shop, amount: sumOf(its), times: its.length })).sort((a, b) => cmp(b.amount, a.amount));
}
/** What came back of all of it: neither the sums nor the shops count it. */
export const backOf = (all: readonly Bought[]): Dec =>
  fromMinor(all.reduce((sum, one) => sum + BigInt((one.cameBack ?? '0.00').replace('.', '')), 0n).toString());
export const sumOf = (all: readonly Bought[]): Dec =>
  fromMinor(all.reduce((sum, one) => (counts(one) ? sum + BigInt(one.amount.replace('.', '')) : sum), 0n).toString());

export interface CardSaid {
  readonly figure: string;
  readonly under: string;
}
/** The first figure of the room: what can really go now, why it is no more, and which bills still wait for the same money. */
export function saidOf(card: PocketCard, report: CardReport | undefined, lost: boolean): CardSaid {
  if (!report)
    return {
      figure: lost ? '–' : '…',
      under: lost ? 'The available amount can’t be read right now. We’ll keep checking.' : 'Loading available amount',
    };
  if (report.spending === null) return { figure: '–', under: 'The available amount can’t be read right now. We’ll keep checking.' };
  if (card.status === 'frozen') return { figure: canUse('0'), under: `Frozen. No new purchases. ${canUse(report.spending)} in Spending.` };
  if (card.status !== 'active') return { figure: canUse('0'), under: 'This card can’t be used.' };
  if (isZero(report.spending)) return { figure: canUse('0'), under: 'No money in Spending.' };
  // Money is there, and none of it can go: then none of it can be spent.
  if (report.available !== null && isZero(report.available))
    return { figure: canUse('0'), under: `${report.why ? `${report.why} ` : ''}${canUse(report.spending)} in Spending.` };
  if (report.available === null)
    return { figure: '–', under: `The available amount can’t be read right now. ${canUse(report.spending)} in Spending.` };
  const [now, all] = [canUse(report.available), canUse(report.spending)];
  return { figure: now, under: now === all ? report.why : `${report.why} ${all} in Spending.` };
}

const LIST_MS = 15_000,
  MAKES_MS = 15_000,
  REPORT_MS = 3_000;
export function useCards(engine: CardPart, at: string, to: (at: string) => void) {
  const list = useAsked(
      useCallback(() => engine.list(), [engine]),
      LIST_MS,
    ),
    all = list.is,
    open = useMemo(() => (all ?? []).filter(isOpen), [all]),
    asked = at.split('/')[0]!,
    card = all?.find((one) => one.id === asked) ?? open[0] ?? all?.[0] ?? null,
    id = card?.id ?? null,
    report = useAsked(
      useCallback(async (): Promise<CardReport | null> => (id ? engine.report(id) : null), [engine, id]),
      REPORT_MS,
    ),
    notices = report.is?.notices,
    bought = useMemo(() => (notices ? boughtOf(notices) : null), [notices]),
    since = notices ? knownSince(notices) : null,
    /** Whether a card can be made and used here at all. Null: not known yet. */
    makes = useAsked(
      useCallback(() => engine.tillReady(), [engine]),
      MAKES_MS,
    ),
    [passFor, setPass] = useState<string | null>(null),
    one = useOne();
  /** What came in while somebody looks, and how often: the card gleams, and its line comes in. */
  const seen = useRef<{ card: string | null; ids: ReadonlySet<string> } | null>(null),
    [came, count] = useState<{ n: number; id: string | null }>({ n: 0, id: null });
  useEffect(() => {
    if (!bought) return;
    const ids = new Set(bought.map((x) => x.id)),
      was = seen.current;
    seen.current = { card: id, ids };
    if (!was || was.card !== id) return;
    const fresh = bought.find((x) => !was.ids.has(x.id));
    if (fresh) count(({ n }) => ({ n: n + 1, id: fresh.id }));
  }, [bought, id]);
  const read = async (): Promise<void> => {
    await Promise.all([list.again(), report.again()]);
  };
  return {
    all,
    open,
    card,
    lost: list.lost !== null,
    passOpen: passFor === id,
    passToggle: () => setPass(passFor === id ? null : id),
    refreshPurchases: report.again,
    makes: makes.is ?? null,
    report: report.is ?? undefined,
    reportLost: report.lost !== null,
    bought,
    since,
    came,
    busy: one.busy,
    bad: one.bad,
    hush: one.hush,
    first: () =>
      one.run('first', async () => {
        await engine.first();
        await read();
      }),
    tryOut: () =>
      one.run('try', async () => {
        await engine.tryOut(card!.id);
        await read();
      }),
    freeze: (on: boolean) =>
      one.run(on ? 'freeze' : 'unfreeze', async () => {
        await engine.change(card!.id, on ? 'frozen' : 'active');
        await read();
      }),
    close: () =>
      one.run('close', async () => {
        await engine.change(card!.id, 'closed');
        await read();
      }),
    settle: (next: Partial<CardSettings>) =>
      one.run('settings', async () => {
        await engine.settings(card!, {
          purpose: nameOf(card!),
          perAuthorizationLimit: card!.perAuthorizationLimit,
          onlyMerchant: card!.onlyMerchant ?? null,
          onlyCategory: card!.onlyCategory ?? null,
          ...next,
        });
        await read();
      }),
    make: async (draft: Parameters<CardPart['issue']>[0]) => {
      const ok = await one.run('make', async () => {
        await engine.issue(draft);
        await list.again();
      });
      if (ok) to(draft.cardId);
    },
  };
}
/** The closed card that is being replaced. Where every card is closed that is asked for by itself, unless they choose a new one for something else. */
export const lostOf = (at: string, now: Pick<CardsNow, 'all' | 'open'>): PocketCard | null =>
  at.startsWith('again/')
    ? (now.all?.find((one) => one.id === at.slice(6)) ?? null)
    : now.all?.length && !now.open.length && !at.startsWith('new/')
      ? (now.all.find((one) => !one.replacedByCardId) ?? now.all[0]!)
      : null;
export type CardsNow = ReturnType<typeof useCards>;
/**
 * Whether Card opens on the card from their own wallet: always without another card, and beside an older one once nothing lies in Spending any more.
 * Null: not read yet, so nothing is shown that the next second would take away.
 */
export function opensOnWallet(engine: CardPart, at: string, now: Pick<CardsNow, 'card' | 'report' | 'reportLost'>): boolean | null {
  if (!engine.walletCard?.first) return false;
  if (!now.card || at === 'new') return true;
  if (at !== '' || now.reportLost) return false;
  const { report } = now;
  return report ? report.spending !== null && isZero(report.spending) && isZero(report.held || '0') : null;
}
export const whereWords = (card: PocketCard, categories: CardPart['categories']): string =>
  card.onlyMerchant ??
  (card.onlyCategory ? (categories.find((x) => x.code === card.onlyCategory)?.name ?? 'One merchant category') : 'Any merchant');
export const moneyOf = (one: Bought): string =>
  one.state === 'returned' || one.state === 'won' ? `+${cash(one.amount)}` : cash(one.amount);

/** A purchase and its full return together show the original price, never a gain. */
export const purchaseLine = (one: Bought) =>
  one.paidThenReturned && one.cameBack
    ? { words: 'Paid, then refunded', amount: cash(one.cameBack), quiet: true }
    : { words: stateWords(one), amount: moneyOf(one), quiet: false };
