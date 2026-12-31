/** "You can spend" in words, the same on the laptop and the phone. It adds nothing up: `plug/spend.ts` says each amount. */
import { cmp } from '../../base/dec.ts';
import { useFrozen } from '../../base/frozen.ts';
import { NOT_YET } from '../../base/known.ts';
import { everywhere } from '../../base/locale.ts';
import { keepsSays } from '../../base/spend-day.ts';
import { stopNoun, stopNouns } from '../../base/stop-words.ts';
import { useLive } from '../../base/use-live.ts';
import type { Known } from '../../plug.ts';
import type { PayNow } from '../../plug/pay.ts';
import type { FromTrading, Pocket, SpendNow } from '../../plug/spend.ts';
import { cash, useKnown, useMarket, usePlug, waitsAt } from '../columns/kit.tsx';
import { hadWords } from '../columns/state.tsx';
import { idOf, type Page } from '../columns/trail.ts';

const LATE_MS = 60_000;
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
  /** What keeps all or some of it here now: the limit for 24 hours, a stop, or their own freeze. Null: nothing, or nobody can tell. */
  readonly limit: string | null;
  /** Where it lies, or why it can't be said. */
  readonly parts: readonly string[];
  readonly trading: FromSaid | null;
}
export interface FromSaid {
  readonly words: string;
  /** Opens the move that brings it here. */
  readonly bring: Page | null;
  /** The one stop that would let more come, and its review. */
  readonly free: { readonly words: string; readonly page: Page } | null;
}
/** `isKept`: a sentence of the limit stands before it, and then the one place is told in a sentence too, as Pay does. */
function partsOf({ parts, stillComing, bills, noFee, promised, elsewhere }: SpendNow, isKept: boolean): readonly string[] {
  const there = parts.filter(({ amount }) => amount !== null && cmp(amount, '0') > 0),
    unread = parts.flatMap(({ pocket, amount }) => (amount === null ? [`${IN[pocket][1]} can’t be read right now`] : []));
  const only = there.length === 1 && !unread.length ? there[0]! : null;
  const aside = bills
    ? [`${cash(bills.amount)} is set aside for ${bills.many === 1 ? `${bills.name} on ${dayOf(bills.due)}` : `${bills.many} bills`}`]
    : [];
  if (promised) aside.push(`${cash(promised)} is promised already`);
  if (elsewhere) aside.push(`${cash(elsewhere)} in your wallet is another coin or on another network, so it can’t pay by name`);
  if (noFee) aside.push(`${cash(noFee)} in your wallet waits for the network’s fee`);
  const soon = cmp(stillComing, '0') > 0 ? [`${cash(stillComing)} is on its way`] : [];
  if (only) return [isKept ? `All of it is ${IN[only.pocket][0]}` : IN[only.pocket][0].replace(/^i/, 'I'), ...aside, ...soon];
  return [...there.map(({ pocket, amount }) => `${cash(amount)} ${IN[pocket][0]}`), ...unread, ...aside, ...soon];
}
const LABEL = 'You can spend';
function nowSaid(now: Known<SpendNow | null>, day: PayNow['today'] | undefined): Omit<Said, 'trading'> | null {
  if (now.is === 'loading') return { label: LABEL, figure: '…', limit: null, parts: [] };
  if (now.is === 'unknown') return { label: LABEL, figure: '–', limit: null, parts: [now.why] };
  if (now.value === null) return null;
  const late = now.is === 'old' && Date.now() - now.at >= LATE_MS;
  // An old sum says nothing about what can go at this moment.
  const limit = late ? null : keepsSays(now.value, day, cash);
  return {
    label: late ? hadWords(now.at, 'You could spend') : limit ? `${LABEL} now` : LABEL,
    figure: cash((limit === null ? undefined : now.value.today) ?? now.value.now),
    limit,
    parts: partsOf(now.value, limit !== null),
  };
}
/** Null: whoever looks has no account of their own here, and the room stays as it is for them. */
export function useSpend(): Said | null {
  const plug = usePlug(),
    now = nowSaid(useLive<SpendNow | null>(plug.spend?.now ?? NOT_YET), useKnown(plug.pay?.now)?.today),
    told = useLive<FromTrading | null>(plug.spend?.trading ?? NOT_YET),
    from = 'value' in told ? told.value : null,
    lies = useKnown(plug.money?.places)?.find((one) => one.where === 'trading'),
    next = from?.next ?? null,
    market = useMarket(next?.market),
    trades = useKnown(plug.positions) ?? [],
    side = trades.find((one) => one.market === next?.market)?.side,
    frozen = useFrozen(plug);
  if (!plug.spend || !now) return null;
  // Nothing goes out and nothing comes over from trading. Where the money is stays said.
  if (frozen) return { ...now, label: LABEL, figure: cash('0'), limit: 'Your account is frozen, so nothing goes out.', trading: null };
  // Whoever has nothing in trading hears nothing about it. While the limit or a stop keeps some here, more from there lets nobody spend more.
  if (now.limit !== null || !lies || cmp(lies.value, '0') <= 0) return { ...now, trading: null };
  const parts = now.parts.length ? now.parts : now.figure === cash('0') ? ['Nothing to pay with outside trading yet'] : now.parts;
  if (told.is === 'loading') return { ...now, parts, trading: { words: 'Reading what trading can add…', bring: null, free: null } };
  if (!from) return { ...now, parts, trading: null };
  const stop =
    next && market && side
      ? `${next.first ? 'Set' : 'Move'} the ${idOf(plug, market.id)} ${stopNoun(side)} to ${waitsAt(market, next.stop)}`
      : null;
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
              words: `${stop}: ${cash(next.more)} more`,
              page: { k: 'sure', draft: { do: 'protect', market: next.market, stop: next.stop, target: 'keep' } },
            }
          : null,
    },
  };
}
/** `stops`: what ends their open trades, by name. Empty: none is open. */
function wordsOf({ most, arrives, fee, held, reaches, words }: FromTrading, stops: string): string {
  if (arrives === null || most === null) return words ?? 'What trading could add can’t be read right now.';
  // The same amount as in the form that brings it over, and as the exchange lets go: the fee is told here and changes no figure.
  if (cmp(arrives, '0') > 0)
    return [
      `Trading can add ${cash(most)}${fee && cmp(fee, '0') > 0 ? `, ${cash(fee).replace(/\.00$/, '')} of it is the fee` : ''}`,
      // A trade without one can't reach it: then that is said instead.
      ...(reaches && stops ? [`Every trade still reaches its ${stops}`] : words ? [words] : []),
    ].join('. ');
  if (held === 'missing') return `Trading can add nothing yet. ${words ?? ''}`.trim();
  if (held === 'shut' && words) return words;
  return held === 'trades' ? 'Trading can add nothing: your trades need all of it' : 'Trading has nothing free to add';
}
