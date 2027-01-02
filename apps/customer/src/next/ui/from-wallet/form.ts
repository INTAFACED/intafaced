/** "From my wallet", where somebody buys or sells a coin: what is typed, what it would come to, and what stands in the way. Once, for the phone and the Mac. */
import { noBetter } from '../../base/cents.ts';
import { useEffect, useRef, useState } from 'react';
import { add, cmp, div, isDec, isZero, mul, round, sub, toStep } from '../../base/dec.ts';
import type { Dec, Market, MarketId, Refused } from '../../plug.ts';
import type { Every, FromWallet, Sum, WalletAsk, WalletNow, WalletOrder, WalletProblem, WalletWay } from '../../plug/from-wallet.ts';
import { useKnown, usePlug, type Step } from '../columns/kit.tsx';
import { useStep } from '../columns/pieces.tsx';
import { walletHas, type WalletHas } from '../columns/can.ts';
import { useKept } from '../columns/kept.ts';
import { plainly } from '../columns/number.ts';
import { AT_FIRST, WAYS } from './ways.ts';

/** Null: its service doesn't run, or it can't trade this coin. The form is complete without it. */
export function useTradesFromWallet(symbol: string | undefined): FromWallet | null {
  const it = usePlug().fromWallet,
    here = useKnown(it?.here),
    now = useKnown(it?.now);
  return it && here && symbol && now?.coins.includes(symbol) ? it : null;
}
/** What of a coin lies in the wallet that trades it, or why nobody can say that. */
export function useWalletHas(symbol: string | undefined): WalletHas {
  const plug = usePlug();
  useKnown(plug.fromWallet?.here);
  useKnown(plug.fromWallet?.now);
  return symbol === undefined ? { is: 'none' } : walletHas(plug, symbol);
}
/** What is theirs in it. Nothing: it isn't here, or nobody could read it. */
export const useWalletOrders = (): readonly WalletOrder[] => useKnown(usePlug().fromWallet?.items) ?? [];

const good = (t: string): Dec | null => {
  const x = plainly(t.replace(/[$\s]/g, ''));
  return isDec(x) && cmp(x, '0') > 0 ? x : null;
};
/** A price so many percent from now, on the market's own steps. */
const away = (mark: Dec | null, m: Market | null, percent: number): Dec =>
  mark && m ? toStep(mul(mark, div(String(100 + percent), '100', 'half-up'), 'half-up'), m.priceStep(mark), 'half-up') : '';
const FAR = { buy: [-1, -3, -5, -10], sell: [1, 3, 5, 10], stop: [-3, -5, -10, -20] } as const;
const QUOTE_WAITS = 350,
  QUOTE_AGAIN = 12_000;

export interface WalletAsked {
  coin: string;
  side: 'buy' | 'sell';
  amount?: string;
  price?: Dec;
  market: MarketId | null;
}
export function useWalletForm(it: FromWallet, { coin, side, amount, price: first, market }: WalletAsked) {
  const plug = usePlug(),
    now = useKnown(it.now),
    m = useKnown(plug.markets)?.find((x) => x.id === market) ?? null,
    mark = useKnown(market ? plug.quote(market) : undefined)?.mark ?? null,
    elsewhere = useLiesElsewhere(now ?? null, side === 'buy' ? 'USDC' : coin),
    noWallet = useStep('wallet'),
    [opened] = useState(() => Date.now()),
    [way, turn] = useState<WalletWay>(first ? 'at price' : 'now'),
    [text, type] = useState(amount ?? ''),
    [part, take] = useState<Dec | null>(null),
    [typedPrice, setPrice] = useState<Partial<Record<WalletWay, string>>>(first ? { 'at price': first } : {}),
    [every, setEvery] = useState<Every>('week'),
    [times, setTimes] = useState<number>(AT_FIRST.times),
    [days, setDays] = useState<number>(AT_FIRST.days),
    [proving, prove] = useState(false),
    [said, say] = useState<string | null>(null),
    once = useRef(false);
  const buys = side === 'buy',
    from = buys ? 'USDC' : coin,
    have = now?.wallet === 'ready' ? (now.have[from] ?? null) : null,
    /** A price that is offered stays where it was once the form showed it. */
    offered = useKept([way, side, m?.id, !!mark], () => away(mark, m, way === 'stop' ? -10 : buys ? -3 : 3)),
    priceText = typedPrice[way] ?? offered,
    price = good(priceText),
    typed = part && have ? round(mul(have, part, 'floor'), buys ? 2 : 8, 'floor') : good(text),
    /** All of a coin is all of it: what stands in the form ends after eight digits, and the rest of them would stay behind in the wallet. */
    give = !buys && have && typed && cmp(typed, round(have, 8, 'floor')) === 0 ? have : typed;
  const ask: WalletAsk | null =
    !give || cmp(give, '0') <= 0
      ? null
      : way === 'now'
        ? { do: 'now', side, coin, give, opened }
        : way === 'repeat'
          ? { do: 'repeat', side: 'buy', coin, give, every, times, opened }
          : !price
            ? null
            : way === 'stop'
              ? { do: 'stop', side: 'sell', coin, give, price, days, opened }
              : { do: 'at price', side, coin, give, price, days, opened };
  const problems = ask ? it.look(ask) : [],
    trouble: WalletProblem | undefined = problems.find((p) => p.weight === 'stops') ?? problems[0];

  // What it would come to, from whoever would trade it. It is asked once the typing rests, and again while it stands there.
  const [quoted, quote] = useState<{ key: string; is: { about: Dec; least: Dec } | Refused } | null>(null),
    key =
      ask?.do === 'now' && trouble?.weight !== 'stops' && now?.wallet === 'ready' ? JSON.stringify([ask.side, ask.coin, ask.give]) : null;
  useEffect(() => {
    if (!key) return;
    let over = false,
      t: ReturnType<typeof setTimeout>;
    const [askSide, askCoin, askGive] = JSON.parse(key) as ['buy' | 'sell', string, Dec],
      read = (): void => {
        void it
          .quote({ do: 'now', side: askSide, coin: askCoin, give: askGive, opened })
          .catch((): Refused => ({ refused: 'next.no_answer', words: 'No price available right now.' }))
          .then((is) => {
            if (over) return;
            quote({ key, is });
            t = setTimeout(read, QUOTE_AGAIN);
          });
      };
    t = setTimeout(read, QUOTE_WAITS);
    return () => {
      over = true;
      clearTimeout(t);
    };
  }, [key, it, opened]);
  const answer = quoted && quoted.key === key ? quoted.is : null;
  let gets: Sum | null = null,
    least: Sum | null = null;
  const comes = buys ? coin : 'USDC';
  if (answer && 'about' in answer) {
    gets = { asset: comes, amount: answer.about };
    least = { asset: comes, amount: answer.least };
  } else if (ask && 'price' in ask)
    gets = {
      asset: comes,
      amount: buys ? round(div(ask.give, ask.price, 'floor'), 6, 'floor') : noBetter(mul(ask.give, ask.price, 'floor')),
    };

  const run = (work: () => Promise<{ ok: true } | Refused>): void => {
    if (once.current) return;
    once.current = true;
    prove(true);
    say(null);
    void work()
      .catch((): Refused => ({ refused: 'next.no_answer', words: 'No response yet. Try again in a moment.' }))
      .then((o) => {
        once.current = false;
        prove(false);
        if ('refused' in o) say(o.words);
      });
  };
  /** What has to be there before anything can be ordered, one press at a time. */
  const step: Step | undefined =
    noWallet ??
    (now?.wallet === 'unproven'
      ? { words: proving ? 'Check your wallet' : 'Verify your wallet', start: async () => run(() => it.prove()) }
      : undefined);
  return {
    way,
    ways: WAYS[side].filter(([k]) => k !== 'repeat' || now?.repeats !== false).filter(([k]) => k !== 'stop' || now?.repeats !== false),
    turn: (to: WalletWay) => {
      turn(to);
      say(null);
    },
    text,
    type,
    part,
    take,
    give,
    price: priceText,
    setPrice: (t: string | null) => setPrice((all) => ({ ...all, [way]: t ?? offered })),
    prices: FAR[way === 'stop' ? 'stop' : side].map((n): readonly [string, string] => [
      `${n < 0 ? '−' : '+'}${Math.abs(n)}%`,
      away(mark, m, n),
    ]),
    /** How far that is from now, as a share. */
    far: price && mark ? sub(div(price, mark, 'half-up'), '1') : null,
    every,
    setEvery,
    times,
    setTimes: (n: number) => setTimes(Math.max(2, Math.min(now?.most.times ?? 52, n))),
    days,
    setDays,
    now: now ?? null,
    have,
    elsewhere,
    mark,
    market: m,
    ask,
    trouble,
    gets,
    least,
    /** All that one that repeats takes. */
    together: give && way === 'repeat' ? mul(give, String(times), 'floor') : null,
    /** The next press shows whose wallet it is. */
    proves: !noWallet && now?.wallet === 'unproven',
    /** Why there is no price for it. */
    noQuote: answer && 'refused' in answer ? answer.words : null,
    reading: !!key && !answer,
    step,
    busy: proving,
    said,
    /** There is nothing in the wallet, and something to try it with can be had. */
    gift: now?.wallet === 'ready' && now.gift?.length ? now.gift : null,
    takeGift: () => run(() => it.gift()),
    ready: !!ask && trouble?.weight !== 'stops' && now?.wallet === 'ready' && !step,
  };
}
export type WalletForm = ReturnType<typeof useWalletForm>;
/** "Base": said beside the amount in their wallet once that wallet also trades on a network which this amount doesn't count. Otherwise null. */
export function useCountedOn(): string | null {
  const plug = usePlug(),
    it = plug.fromWallet,
    here = useKnown(it?.here),
    now = useKnown(it?.now),
    on = useKnown(plug.money?.places)?.find((x) => x.where === 'wallet')?.on;
  if (!here || !on?.length || !now?.network || on.includes(now.network) || !Object.values(now.have).some((x) => !isZero(x))) return null;
  return on.length > 2 ? `${on.length} other networks` : on.join(' and ');
}
export interface Elsewhere extends Sum {
  /** The networks it lies on, by name. */
  readonly on: readonly string[];
}
/** The same wallet has more of it on networks that no order from it trades on. Null: it hasn't, or nobody can say. */
export function useLiesElsewhere(now: WalletNow | null, asset: string): Elsewhere | null {
  const plug = usePlug(),
    all = useKnown(plug.holdings),
    on = useKnown(plug.money?.places)?.find((x) => x.where === 'wallet')?.on,
    here = now?.wallet === 'ready' ? now.have[asset] : undefined;
  if (!all || !on?.length || !now?.network || on.includes(now.network) || here === undefined) return null;
  const amount = all
    .filter((x) => x.where === 'wallet' && x.asset === asset && !x.onItsWay && !x.aside)
    .reduce((n, x) => add(n, x.amount), '0');
  return cmp(amount, here) > 0 ? { asset, amount, on } : null;
}
/** What the wallet has of it, for the line over the button. */
export const haveWords = (now: WalletNow | null, asset: string, words: (x: Sum) => string): string | null => {
  const amount = now?.wallet === 'ready' ? now.have[asset] : undefined;
  return amount === undefined
    ? null
    : isZero(amount)
      ? `There ${asset === 'USDC' ? 'are no dollars' : `is no ${asset}`} in your wallet`
      : `${words({ asset, amount })} in your wallet`;
};
