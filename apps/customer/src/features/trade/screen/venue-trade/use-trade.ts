import type { Draft } from '../../../../shared/trace';
import { useMemo, useRef, useState } from 'react';
import { useVenueTickers } from '../../../../data';
import { formatAmount, parseAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import { useDebouncedValue } from '../../../../shared/use-debounced';
import { EMBEDDED_WALLET_RDNS, usePolled, useWallet } from '../../../protocol';
import type { VenueUp } from '../../venue-api';
import type { CashOffer, ConvertPair } from '../../venue-convert-api';
import { useVenueApi } from '../../venue/VenueKit';
import { useLimitReview } from './limit-review';
import { useVenueConversion } from '../convert/venue-conversion';
import type { TradeCopy } from './copy';
import {
  cutTo,
  freeOf,
  inOrder,
  joinOf,
  netOf,
  over,
  PAY,
  placesOf,
  protectionPrice,
  reachable,
  roundUp,
  times,
  units,
  type TradeTab,
} from './math';
import { useMoveToSpot } from './use-move-to-spot';
import { usePricesAway } from '../../venue/prices-away';

const PRICE_POLL_MS = 5_000;
const PRICE_PAUSE_MS = 500;
const SPEND_PLACES = 6;

export type Asked = { asset: string | null; from: string | null; to: string | null };

export function useMadeWalletConnect(): () => Promise<void> {
  const wallet = useWallet();
  return async () => {
    if (wallet.status === 'connected') return;
    const own = wallet.wallets.find((entry) => entry.info.rdns === EMBEDDED_WALLET_RDNS);
    if (own) await wallet.connect(own);
  };
}

export function useTrade({
  owner,
  status,
  pairs,
  cash,
  paused,
  tab,
  asked,
  draft,
  onAssetChange,
  t,
}: {
  owner: string;
  status: VenueUp;
  pairs: readonly ConvertPair[];
  cash: readonly CashOffer[];
  paused: boolean;
  tab: TradeTab;
  asked: Asked;
  draft?: { saved: Draft | undefined; write: (value: Draft) => void };
  onAssetChange: (asset: string) => void;
  t: TradeCopy;
}) {
  const conversion = useVenueConversion(owner, status);
  const limitReview = useLimitReview(owner, conversion);
  const connectMade = useMadeWalletConnect();
  const venue = useVenueApi();
  const tickers = useVenueTickers();
  const coins = useMemo(() => inOrder([...new Set(pairs.filter((p) => p.quote === PAY).map((p) => p.base))]), [pairs]);
  const first = coins[0] ?? null;
  const [coin, setCoin] = useState<string | null>(asked.asset);
  const [chosen, setChosen] = useState<{ from: string; to: string } | null>(
    asked.from && asked.to
      ? { from: asked.from, to: asked.to }
      : asked.asset && coins.includes(asked.asset)
        ? { from: PAY, to: asked.asset }
        : null,
  );
  const [amount, setAmount] = useState(draft?.saved?.amount ?? '');
  const [inCoin, setInCoin] = useState(draft?.saved?.inCoin ?? false);
  const [limit, setLimit] = useState(false);
  const [target, setTarget] = useState('');
  const balances = conversion.account.balances.data?.value ?? null;
  const move = useMoveToSpot(owner, balances, conversion.account.reload, t);

  const base = coin ?? first ?? '';
  const firstPair = pairs[0];
  const from = tab === 'buy' ? PAY : tab === 'sell' ? base : (chosen?.from ?? (first ? PAY : (firstPair?.quote ?? PAY)));
  const to = tab === 'buy' ? base : tab === 'sell' ? PAY : (chosen?.to ?? first ?? firstPair?.base ?? '');
  const joined = joinOf(pairs, cash, from, to);
  const pair = joined?.pair ?? null;
  const side = joined?.side ?? 'buy';
  const partner = joined?.cash ?? null;
  const byCoin = tab === 'buy' && inCoin;
  const resting = tab === 'convert' && limit;

  const best = usePolled(
    (signal) => (pair ? venue.bestPrices(pair.symbol, signal) : Promise.resolve(null)),
    `trade-sheet-price:${pair?.symbol ?? 'none'}`,
    PRICE_POLL_MS,
  );
  const priceReadAt = best.data?.asOf ?? null;
  const price = best.data ? (side === 'buy' ? best.data.value.ask : best.data.value.bid) : null;
  const most = best.data?.slippageCapBps;
  const bound = pair && most?.known ? protectionPrice(side, price, Number(most.value), pair.tickSize) : null;
  const rows = tickers.status === 'ready' ? tickers.data.value : null;

  const typed = units(amount);
  const filled = typed !== null && typed > 0n;
  const boundUnits = units(bound);
  const spend = !filled ? null : !byCoin ? typed : boundUnits === null ? null : roundUp(times(typed, boundUnits), SPEND_PLACES);
  const free = partner ? partner.available : freeOf(balances, from);
  const freeUnits = units(free);
  const places = byCoin || side === 'sell' ? placesOf(pair?.lotSize) : 2;
  const cap = pair?.maxPerConvert && pair.maxPerConvert.asset === from ? pair.maxPerConvert : null;
  const tooLarge = spend !== null && cap !== null && spend > parseAmount(cap.amount);
  const short = !tooLarge && spend !== null && freeUnits !== null && spend > freeUnits;
  const priceUnits = units(price);
  const min = pair?.minOrderNotional ?? null;
  const worth = spend === null || partner ? null : side === 'buy' ? spend : priceUnits === null ? null : times(spend, priceUnits);
  const tooSmall = !short && !tooLarge && worth !== null && min !== null && worth < parseAmount(min);
  const empty = free !== null && freeUnits === 0n;
  const away = usePricesAway(pair?.symbol);
  const ready = away === null && spend !== null && freeUnits !== null && !short && !tooLarge && !tooSmall && !paused && pair !== null;

  const order = ready && pair && spend !== null ? { from, to, amount: spend, market: pair.symbol, side } : null;
  const reviewing = useRef<typeof order>(null);
  const ask = ready ? `${from}>${to}:${formatAmount(spend)}` : null;
  const settled = useDebouncedValue(ask, PRICE_PAUSE_MS);
  const wanted = !resting && !conversion.reviewing && ask !== null && ask === settled && conversion.quote.state === 'idle' ? ask : null;
  useWhenSet(wanted, () => {
    if (order && !reviewing.current) void conversion.getPrice(order, { quiet: true });
  });

  const quote = conversion.shown;
  const targetUnits = units(target);
  const rateUnits = resting ? (targetUnits ?? 0n) : (priceUnits ?? 0n);
  const through = partner && spend !== null ? times(spend, parseAmount(partner.rate)) : spend;
  const guess = through === null || rateUnits <= 0n ? null : side === 'buy' ? over(through, rateUnits) : times(through, rateUnits);
  const net = quote ? netOf(quote) : null;
  const getPlaces = side === 'buy' ? placesOf(pair?.lotSize) : 2;
  const getAbout = net ?? (guess === null ? null : cutTo(formatAmount(guess), getPlaces));

  const reset = () => {
    reviewing.current = null;
    limitReview.close();
    conversion.reset();
  };
  const canRest = resting && ready && targetUnits !== null && targetUnits > 0n && partner === null;

  const restart = () => {
    draft?.write({ amount: '', inCoin: false });
    setAmount('');
    reset();
  };
  const type = (next: string) => {
    if (next === amount) return;
    reset();
    draft?.write({ amount: next, inCoin });
    setAmount(next);
  };
  const shareOf = (parts: bigint) => {
    if (freeUnits === null) return;
    const part = freeUnits / parts;
    const value = byCoin ? (boundUnits ? over(part, boundUnits) : null) : part;
    if (value !== null && value !== undefined) type(cutTo(formatAmount(value), places));
  };

  return {
    conversion,
    limitReview,
    tab,
    pairs,
    cash,
    paused,
    coins,
    from,
    to,
    base: pair?.base ?? base,
    selectedAsset: coin ?? undefined,
    pair,
    away,
    side,
    partner,
    price,
    priceReadAt,
    bound,
    rows,
    balances,
    move,
    amount,
    typed,
    spend,
    free,
    cap,
    min,
    places,
    short,
    tooLarge,
    tooSmall,
    empty,
    ready,
    quote,
    getAbout,
    byCoin,
    resting,
    target,
    canRest,
    type,
    shareOf,
    restart,
    setTarget: (next: string) => {
      reset();
      setTarget(next);
    },
    setInCoin: (next: boolean) => {
      setInCoin(next);
      restart();
      draft?.write({ amount: '', inCoin: next });
    },
    setLimit: (next: boolean) => {
      setLimit(next);
      reset();
    },
    pickCoin: (next: string) => {
      onAssetChange(next);
      setCoin(next);
      restart();
    },
    pickFrom: (next: string) => {
      const options = reachable(pairs, next, cash);
      setChosen({ from: next, to: options.includes(to) ? to : (options[0] ?? to) });
      restart();
    },
    pickTo: (next: string) => {
      setChosen({ from, to: next });
      restart();
    },
    swap: () => {
      if (partner) return;
      setChosen({ from: to, to: from });
      restart();
    },
    clearPair: () => {
      setChosen(null);
      restart();
    },
    review: async () => {
      if (!order || reviewing.current) return;
      reviewing.current = order;
      try {
        await connectMade();
        if (reviewing.current !== order) return;
        const current = quote && conversion.matchesRequest(quote, order) && Date.now() < Date.parse(quote.freshUntil);
        const fresh = current ? quote : await conversion.getPrice(order);
        if (fresh && reviewing.current === order) {
          draft?.write({ amount: '', inCoin: false });
          conversion.setReviewing(true);
        }
      } finally {
        if (reviewing.current === order) reviewing.current = null;
      }
    },
    reprice: async () => {
      if (order) await conversion.getPrice(order);
    },
    reviewLimit: async () => {
      if (!canRest || spend === null || targetUnits === null || pair === null) return;
      await connectMade();
      await limitReview.open({ from, to, side, amount: formatAmount(spend), price: formatAmount(targetUnits), pair });
    },
    moveIn: async (value: string) => {
      await connectMade();
      await move?.move(value);
    },
  };
}
export type Trade = ReturnType<typeof useTrade>;
