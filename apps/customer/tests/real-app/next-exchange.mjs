import { expect } from './journey.mjs';
import { info } from './exchange-reads.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { venueRecord } from './venue.mjs';

// What the exchange itself holds for one wallet, for the walk of the new front on Hyperliquid's own test network
// (next-hl-venue.pw.mjs). Live it is asked of the exchange directly, past our services and our adapter, so an answer of ours can
// never prove a step. In a pull request the same questions go to the TEST exchange's own record. Read only.
const SCALE = toUnits('1');
const plain = (amount) => fromUnits(toUnits(amount));
const symbolOf = (coin) => `${coin}-PERP`;
const sideOf = (s) => (s === 'B' ? 'buy' : 'sell');
/** "follows 5%": how far behind the best price the exchange keeps it. Its price moves, so no walk compares that. */
const followed = (condition) => /retracement ([\d.]+%?)/.exec(condition ?? '')?.[1] ?? null;
/** External: what the exchange calls an order that may only wait ("add liquidity only"). */
const LASTS = { Alo: 'post only', ALO: 'post only' };
const sum = (all, of) => all.reduce((n, one) => n + toUnits(of(one)), 0n);

const hyperliquid = {
  async account(user) {
    const state = await info({ type: 'clearinghouseState', user });
    // External: its `withdrawable` is what nothing stands on. The dollar a withdrawal costs is not taken off there.
    return { equity: state.marginSummary.accountValue, free: state.withdrawable };
  },
  async positions(user) {
    const { assetPositions } = await info({ type: 'clearinghouseState', user });
    return assetPositions
      .map(({ position }) => position)
      .filter(({ szi }) => toUnits(szi) !== 0n)
      .map(({ coin, szi, entryPx, leverage }) => ({
        symbol: symbolOf(coin),
        side: szi.startsWith('-') ? 'short' : 'long',
        size: szi.replace('-', ''),
        entry: entryPx,
        leverage: leverage.value,
        marginMode: leverage.type,
      }));
  },
  /** How the next trade in a market stands: "1x isolated" on its own margin, "1x cross" on the whole account. */
  async setting(user, coin) {
    const { value, type } = (await info({ type: 'activeAssetData', user, coin })).leverage;
    return `${value}x ${type}`;
  },
  /** What stands behind a trade that has its own margin, less or more what it cost: it moves with that money and never with the price. */
  async behind(user, symbol) {
    const { assetPositions } = await info({ type: 'clearinghouseState', user });
    return assetPositions.find(({ position }) => symbolOf(position.coin) === symbol)?.position.leverage.rawUsd ?? '0';
  },
  /** `cloid`: our name for it, or the exchange's number where it takes none. The stop and the target behind an entry that waits stand inside it, as its `children`. */
  async orders(user) {
    const one = (o, waits) => ({
      cloid: o.cloid ?? String(o.oid),
      symbol: symbolOf(o.coin),
      side: sideOf(o.side),
      price: o.limitPx,
      size: o.sz,
      reduceOnly: o.reduceOnly,
      trigger: o.isTrigger
        ? {
            role: /^(Stop|Trailing)/.test(o.orderType) ? 'stop_loss' : 'take_profit',
            price: o.triggerPx,
            follows: o.orderType.startsWith('Trailing') ? followed(o.triggerCondition) : null,
          }
        : null,
      waits,
    });
    const all = await info({ type: 'frontendOpenOrders', user });
    const behind = new Map(all.flatMap((o) => (o.children ?? []).map((child) => [child.oid, one(child, true)])));
    return [...all.filter((o) => !behind.has(o.oid)).map((o) => one(o, false)), ...behind.values()];
  },
  /** Its `fee` is the whole fee: the builder's part is inside it. */
  async fills(user, since) {
    return (await info({ type: 'userFillsByTime', user, startTime: since })).map((f) => ({
      order: String(f.oid),
      symbol: symbolOf(f.coin),
      side: sideOf(f.side),
      size: f.sz,
      price: f.px,
      fee: f.fee,
      opens: f.dir.startsWith('Open'),
    }));
  },
  /** The best bid and ask of now. */
  async top(symbol) {
    const { levels } = await info({ type: 'l2Book', coin: symbol.replace('-PERP', '') });
    return { bid: levels[0][0].px, ask: levels[1][0].px };
  },
  /** Every order it took since then, with the furthest price it could fill at and how long it lasts. Resting, filled and gone. */
  async placed(user, since) {
    return (await info({ type: 'historicalOrders', user }))
      .filter(({ order, status }) => order.timestamp >= since && !order.isTrigger && status !== 'rejected')
      .filter(({ order }, i, all) => all.findIndex((one) => one.order.oid === order.oid) === i)
      .map(({ order }) => ({
        price: order.limitPx,
        size: order.origSz,
        reduceOnly: order.reduceOnly,
        lasts: LASTS[order.tif] ?? order.tif,
      }));
  },
  /** What it holds of a coin and of dollars, on the side where coins are kept. */
  async coins(user, coin) {
    const { balances } = await info({ type: 'spotClearinghouseState', user });
    const held = (asset) => plain(balances.find((one) => one.coin === asset)?.total ?? '0');
    return { coin: held(coin), dollars: held('USDC') };
  },
  /** Every dollar there, on both sides. With a trade open its result is in it. */
  async dollars(user) {
    const [{ equity }, { dollars }] = await Promise.all([hyperliquid.account(user), hyperliquid.coins(user, 'USDC')]);
    return fromUnits(toUnits(equity) + toUnits(dollars));
  },
  /** The trades of the coin itself, for dollars. Hyperliquid's test network names that market so only for its first coin, PURR. */
  async coinFills(user, coin, since) {
    return (await info({ type: 'userFillsByTime', user, startTime: since }))
      .filter((f) => f.coin === `${coin}/USDC`)
      .map((f) => ({ order: String(f.oid), side: sideOf(f.side), size: f.sz, price: f.px, fee: f.fee, feeAsset: f.feeToken }));
  },
  /** The addresses of every key this account lets act for it by name. The exchange takes three, and counts one that ran out as well. */
  async permissions(user) {
    return (await info({ type: 'extraAgents', user })).map((one) => one.address);
  },
  async funding(user, since) {
    return sum(await info({ type: 'userFunding', user, startTime: since }), ({ delta }) => delta.usdc);
  },
};

const simulator = {
  async account(owner) {
    const { equity, free } = (await venueRecord(owner, '/account-summary')).value;
    return { equity, free };
  },
  async positions(owner) {
    return (await venueRecord(owner, '/positions')).value.map((p) => ({
      symbol: p.symbol,
      side: p.side,
      size: p.size,
      entry: p.entryPrice,
      leverage: p.leverageBps / 10_000,
      marginMode: p.marginMode,
    }));
  },
  async setting(owner, coin) {
    const { leverageBps, marginMode } = (await venueRecord(owner, '/leverage', { symbol: symbolOf(coin) })).value;
    return `${leverageBps / 10_000}x ${marginMode}`;
  },
  behind: async (owner, symbol) => (await venueRecord(owner, '/isolated-margin', { symbol })).value.margin,
  async orders(owner) {
    return (await venueRecord(owner, '/open-orders')).value.map((o) => ({
      cloid: o.venueClientOrderId ?? o.venueOrderId,
      symbol: o.symbol,
      side: o.side,
      price: o.price,
      size: o.remaining,
      reduceOnly: o.reduceOnly,
      trigger: o.trigger
        ? {
            role: o.trigger.role,
            price: o.trigger.price,
            follows: o.trigger.trail ? `${plain(o.trigger.trail.retracement)}${o.trigger.trail.by === 'percent' ? '%' : ''}` : null,
          }
        : null,
      waits: o.waitsForEntry === true,
    }));
  },
  async fills(owner, since) {
    return (await venueRecord(owner, '/fills', { since: new Date(since).toISOString() })).value.map((f) => ({
      order: f.venueClientOrderId,
      symbol: f.symbol,
      side: f.side,
      size: f.amount,
      price: f.price,
      fee: fromUnits(toUnits(f.venueFee) + toUnits(f.builderFee)),
      opens: f.realisedPnl === null || toUnits(f.realisedPnl) === 0n,
    }));
  },
  top: async (symbol) => (await venueRecord(`0x${'0'.repeat(40)}`, '/best-prices', { symbol })).value,
  async placed(owner, since) {
    return (await venueRecord(owner, '/order-history')).value
      .filter(({ placedAt }) => Date.parse(placedAt) >= since)
      .map(({ order }) => order)
      .filter((o) => !o.trigger && o.status !== 'rejected')
      .map((o) => ({ price: o.price, size: o.amount, reduceOnly: o.reduceOnly, lasts: LASTS[o.timeInForce] ?? o.timeInForce }));
  },
  async coins(owner, coin) {
    const all = (await venueRecord(owner, '/balances')).value;
    const held = (asset) => plain(all.find((one) => one.asset === asset)?.total ?? '0');
    return { coin: held(coin), dollars: held('USDC') };
  },
  dollars: async (owner) => (await simulator.coins(owner, 'USDC')).dollars,
  async coinFills(owner, coin, since) {
    return (await venueRecord(owner, '/fills', { since: new Date(since).toISOString() })).value
      .filter((f) => f.symbol === `${coin}-USDC`)
      .map((f) => ({
        order: f.venueClientOrderId,
        side: f.side,
        size: f.amount,
        price: f.price,
        fee: fromUnits(toUnits(f.venueFee) + toUnits(f.builderFee)),
        feeAsset: f.feeAsset,
      }));
  },
  async permissions(owner) {
    return (await venueRecord(owner, '/agents')).value.map((one) => one.address);
  },
  funding: async () => 0n,
};

/** `kind` is how the file runs (hl-file-run.mjs). A recording says nothing about today, so it can't answer here. */
export function exchangeOf(kind) {
  const read = { 'hl-testnet': hyperliquid, on: simulator }[kind];
  if (!read) throw new Error(`this walk proves what the exchange answers today, so it never runs from a recording (${kind})`);
  const live = kind === 'hl-testnet';
  /** What lies there, in short lines that can be compared whole. */
  const lies = async (owner) => {
    const [positions, orders] = await Promise.all([read.positions(owner), read.orders(owner)]);
    const open = new Map(positions.map((one) => [one.symbol, toUnits(one.size)]));
    /** Smaller than what is open leaves some of it bare. Larger is no harm as long as it can only close, so both are said. */
    const reach = (one) => {
      if (one.waits) return ' waits';
      const [size, held] = [toUnits(one.size), open.get(one.symbol) ?? 0n];
      const larger = size > held ? ` for ${plain(one.size)}` : '';
      return `${size < held ? ' covers a part' : larger}${one.reduceOnly ? '' : ' and may open'}`;
    };
    return {
      positions: positions.map((one) => `${one.side} ${plain(one.size)} ${one.symbol}`),
      exits: orders
        .filter((one) => one.trigger)
        .map(
          (one) => `${one.trigger.role} ${one.trigger.follows ? `follows ${one.trigger.follows}` : plain(one.trigger.price)}${reach(one)}`,
        )
        .sort(),
      orders: orders.filter((one) => !one.trigger).map((one) => `${one.side} ${plain(one.size)} at ${plain(one.price)}`),
    };
  };
  return {
    live,
    ...read,
    lies,
    /** Asked until it says so; the step fails with what it said last. */
    holds: (owner, what, message) =>
      expect
        .poll(() => lies(owner), { message, timeout: 60_000, intervals: [1_000, 2_000, 4_000] })
        .toEqual({ positions: [], exits: [], orders: [], ...what }),
    /**
     * What trading made since then, for a wallet that is flat at both ends: what its sales brought less what its purchases cost, less
     * every fee, with funding. Not the sum of `closedPnl`: Hyperliquid works that out from an entry price it rounds, so it differs
     * from the money by some millionths.
     */
    async made(owner, since) {
      const [fills, funding] = await Promise.all([read.fills(owner, since), read.funding(owner, since)]);
      const cash = fills.reduce((n, one) => n + (toUnits(one.price) * toUnits(one.size) * (one.side === 'sell' ? 1n : -1n)) / SCALE, 0n);
      return cash - sum(fills, (one) => one.fee) + funding;
    },
  };
}
