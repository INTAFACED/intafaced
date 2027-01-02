/** "You can spend" in words, the same on the laptop and the phone. It adds nothing up: `plug/spend.ts` says each amount. */
import { broughtSays, walletOr } from '../../base/brought.ts';
import { cmp } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { everywhere } from '../../base/locale.ts';
import { useSpendNow, type CanSpendNow } from '../../base/spend-now.ts';
import { marginAtStops, stopNoun, stopNouns } from '../../base/stop-words.ts';
import { useLive } from '../../base/use-live.ts';
import type { FromTrading, Pocket, SpendNow } from '../../plug/spend.ts';
import { useKnown, useMarket, usePlug, waitsAt } from '../columns/kit.tsx';
import { cash } from '../columns/figure.ts';
import { hadWords } from '../columns/state.tsx';
import { idOf, type Page } from '../columns/trail.ts';

/** "1 Jan": a bill is due on the same day for everybody. */
const dayOf = (at: number): string => everywhere(at).split(',')[0]!;
const IN: Record<Pocket, readonly [there: string, name: string]> = {
  spending: ['in Spending', 'Spending'],
  savings: ['in savings', 'Your savings'],
  wallet: ['in your wallet', 'Your wallet'],
};
export interface Said {
  readonly label: string;
  /** "$1,020.55", or what stands there until it is read. */
  readonly figure: string;
  /** All they have, where nothing of it can be spent now: then that is the first figure, and never "$0.00" beside money they do have. */
  readonly whole: string | null;
  /** What keeps all or some of it here now: the limit for 24 hours, a stop, or their own freeze. Null: nothing, or nobody can tell. */
  readonly limit: string | null;
  /** Where it lies, or why it can't be said. */
  readonly parts: readonly string[];
  readonly trading: FromSaid | null;
  /** Opens the move of what lies in the wallet they brought to where Pay can use it, if there is one. */
  readonly move: { readonly words: string; readonly page: Page } | null;
  /** Something lies in the wallet we made, and only opening it is missing. */
  readonly openOurs: (() => void) | null;
}
/** What stands in place of the figure beside `whole`. */
export const NOTHING_NOW = 'Nothing now';
/** What the press is called that opens it. */
export const OPEN_OURS = 'Open your INTAFACED wallet';
export interface FromSaid {
  readonly words: string;
  /** Opens the move that brings it here. */
  readonly bring: Page | null;
  /** The one stop that would let more come, and its review. */
  readonly free: { readonly words: string; readonly page: Page } | null;
}
/** `isKept`: a sentence of the limit stands before it, and then the one place is told in a sentence too, as Pay does. */
function partsOf({ parts, stillComing, bills, noFee, promised, elsewhere, brought }: SpendNow, isKept: boolean): readonly string[] {
  const wallet = walletOr(brought, 'your wallet'),
    inIt = (pocket: Pocket): string => (pocket === 'wallet' ? `in ${wallet}` : IN[pocket][0]),
    there = parts.filter(({ amount }) => amount !== null && cmp(amount, '0') > 0),
    unread = parts.flatMap(({ pocket, amount }) =>
      amount === null ? [`${(pocket === 'wallet' && brought?.name) || IN[pocket][1]} can’t be read right now`] : [],
    );
  const only = there.length === 1 && !unread.length ? there[0]! : null;
  const aside = bills
    ? [`${cash(bills.amount)} is set aside for ${bills.many === 1 ? `${bills.name} on ${dayOf(bills.due)}` : `${bills.many} bills`}`]
    : [];
  aside.push(...broughtSays(brought, cash));
  if (promised) aside.push(`${cash(promised)} is promised already`);
  if (elsewhere) aside.push(`${cash(elsewhere)} in ${wallet} is another coin or on another network, so it can’t pay by name`);
  if (noFee) aside.push(`${cash(noFee)} in ${wallet} waits for the network’s fee`);
  const soon = cmp(stillComing, '0') > 0 ? [`${cash(stillComing)} is on its way`] : [];
  if (only) return [isKept ? `All of it is ${inIt(only.pocket)}` : inIt(only.pocket).replace(/^i/, 'I'), ...aside, ...soon];
  return [...there.map(({ pocket, amount }) => `${cash(amount)} ${inIt(pocket)}`), ...unread, ...aside, ...soon];
}
const LABEL = 'You can spend';
/** The move of it, with its one signature. */
export function moveOf(brought: SpendNow['brought']): Said['move'] {
  if (brought?.move) return { words: 'Move to Spending', page: { k: 'shift', from: 'wallet', to: 'spending', amount: brought.move } };
  if (!brought?.home) return null;
  const { to, amount } = brought.home;
  return {
    words: `Move ${cash(amount)}`,
    page: { k: 'send', to, name: 'INTAFACED wallet', asset: 'USDC', amount, from: 'wallet' },
  };
}
function nowSaid(now: CanSpendNow): Omit<Said, 'trading' | 'openOurs' | 'whole'> {
  if (now.is === 'reading') return { label: LABEL, figure: '…', limit: null, parts: [], move: null };
  if (now.is === 'unknown') return { label: LABEL, figure: '–', limit: null, parts: [now.why], move: null };
  const limit = now.says(cash);
  return {
    label: now.is === 'late' ? hadWords(now.at, 'You could spend') : limit && now.held !== 'frozen' ? `${LABEL} now` : LABEL,
    figure: cash(now.sum),
    limit,
    parts: partsOf({ ...now.of, parts: now.parts }, limit !== null),
    move: now.is === 'now' ? moveOf(now.of.brought) : null,
  };
}
/** Null: whoever looks has no account of their own here, and the room stays as it is for them. */
export function useSpend(): Said | null {
  const plug = usePlug(),
    can = useSpendNow(plug),
    opens = plug.spend?.openOurs,
    openOurs = opens && can && 'of' in can && can.is === 'now' && can.of.brought?.ours ? () => void opens() : null,
    everything = useKnown(plug.account)?.everything ?? '0',
    told = useLive<FromTrading | null>(plug.spend?.trading ?? NOT_YET),
    from = 'value' in told ? told.value : null,
    places = useKnown(plug.money?.places),
    lies = places?.find((one) => one.where === 'trading'),
    /** A place that isn't read could have more, and then nobody knows what everything comes to. */
    none = can?.is === 'now' && cmp(can.sum, '0') === 0 && cmp(everything, '0') > 0 && !!places?.every((one) => one.read !== 'unknown'),
    now = can && { ...nowSaid(can), openOurs, whole: none ? cash(everything) : null },
    next = from?.next ?? null,
    market = useMarket(next?.market),
    trades = useKnown(plug.positions) ?? [],
    side = trades.find((one) => one.market === next?.market)?.side;
  if (!now) return null;
  // Whoever has nothing in trading hears nothing about it. While the limit or a stop keeps some here, more from there lets nobody spend more.
  if (now.limit !== null || !lies || cmp(lies.value, '0') <= 0) return { ...now, trading: null };
  // What leaves trading lands in the wallet they brought, which is of no use where that one can't pay.
  if (can && 'of' in can && can.of.brought && !can.of.brought.pays && from?.to !== 'spending')
    return { ...now, parts: now.parts.length ? now.parts : ['No spendable balance outside Trading'], trading: null };
  const parts = now.parts.length
    ? now.parts
    : now.figure === cash('0')
      ? ['Your money is in Trading. Transfer it out to spend it']
      : now.parts;
  if (told.is === 'loading') return { ...now, parts, trading: { words: 'Checking available funds in Trading…', bring: null, free: null } };
  if (!from) return { ...now, parts, trading: null };
  const stop = next && market && side ? `Review ${idOf(plug, market.id)} ${stopNoun(side)} at ${waitsAt(market, next.stop)}` : null;
  return {
    ...now,
    parts,
    trading: {
      words: wordsOf(from, stopNouns(trades.map((one) => one.side))),
      bring:
        from.to && from.most !== null && cmp(from.arrives ?? '0', '0') > 0
          ? { k: 'shift', from: 'trading', to: from.to, amount: from.most }
          : null,
      free:
        next && stop
          ? {
              words: `${stop} · ${cash(next.more)} more available`,
              page: { k: 'sure', draft: { do: 'protect', market: next.market, stop: next.stop, target: 'keep' } },
            }
          : null,
    },
  };
}
/** `stops`: what ends their open trades, by name. Empty: none is open. */
function wordsOf({ most, arrives, fee, held, reaches, words }: FromTrading, stops: string): string {
  if (arrives === null || most === null) return words ?? 'Available transfer from Trading unknown.';
  // The same amount as in the form that brings it over, and as the exchange lets go: the fee is told here and changes no figure.
  if (cmp(arrives, '0') > 0)
    return [
      `From Trading ${cash(most)} · Fee ${fee === null ? 'unknown' : cash(fee).replace(/\.00$/, '')} · You receive ${cash(arrives)}`,
      // A trade without one can't reach it: then that is said instead.
      ...(reaches && stops ? [marginAtStops(stops)] : words ? [words] : []),
    ].join('. ');
  if (held === 'missing') return `No funds available from Trading. ${words ?? ''}`.trim();
  if (held === 'shut' && words) return words;
  return held === 'trades' ? 'All funds in Trading are reserved for positions' : 'No funds available from Trading';
}
