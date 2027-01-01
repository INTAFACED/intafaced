/**
 * A pretend exchange with our service in front of it, for buying and selling one coin with exact amounts. It keeps the price it fixed,
 * as ours does, and it can lose an answer, answer something else, fill a part, or say nothing.
 */
import { div, mul } from '@intafaced/money-math';
import { venueClientOrderId } from '@intafaced/venue-contracts';
import { vi } from 'vitest';
import { add, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import { slippageLimit, type VenueOrder } from '../../../features/trade/plain';
import type { ConvertQuote } from '../../../features/trade/venue-convert-api';
import { capOf, slipOf, type OwnSlips } from '../../base/slippage';
import type { Draft, Preview } from '../../plug';
import type { Allow } from '../access';
import { createOrders } from '../orders/engine';
import { createCoins } from './coins';

export const OWNER = '0x00000000000000000000000000000000000000a1';
export const PAIR = {
  symbol: 'BTC-USDC',
  base: 'BTC',
  quote: 'USDC',
  maxPerConvert: null as null | { asset: string; amount: string },
  minOrderNotional: '10',
  lotSize: '0.00001',
  tickSize: '1',
};
const ok = <T>(data: T) => ({ ok: true as const, data });
const lost = { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };
const says = (code: string, message: string) => ({ ok: false as const, reason: 'refused' as const, status: 422, code, message });
const BPS = dec('10000')!;

export type QuoteFault =
  'cut' | 'fee unknown' | 'own fee unknown' | 'fill unknown' | 'thin' | 'no connection' | 'too small' | Partial<ConvertQuote>;
export type AcceptFault = 'cut' | 'other key' | 'other order' | 'other signer' | 'other exchange' | 'refused';
export type SubmitFault = 'cut before' | 'cut after' | 'silent' | 'refused' | 'half' | 'nothing' | 'blind';
interface Row {
  quote: ConvertQuote;
  signed: boolean;
  withdrawn: boolean;
  refused: boolean;
  order: VenueOrder | null;
}
export interface Went {
  readonly key: string;
  readonly side: 'buy' | 'sell';
  readonly size: string;
  readonly limit: string;
}

export function world() {
  const state = {
    ask: '50000',
    bid: '49990',
    cap: '150',
    venueBps: '7',
    ownBps: '10',
    windowMs: 15_000,
    dollars: dec('1000')! as Scaled,
    coin: dec('0.5')! as Scaled,
    aside: ZERO as Scaled,
    /** Dollars that open trades and orders keep. */
    held: ZERO as Scaled,
    /** What another order keeps of the coin. */
    kept: ZERO as Scaled,
    /** What the wallet said the last time it was asked for something. */
    turnedDown: {} as Partial<Record<string, string>>,
    /** What the person agreed to pay us at most, in hundredths of a percent. */
    agreed: '10',
    paused: false,
    mode: null as null | 'limit_only' | 'cancel_only',
    /** Why the orders refuse one that waits for a price of its own. */
    waits: null as string | null,
    haveUnread: false,
    quote: null as QuoteFault | null,
    accept: null as AcceptFault | null,
    submit: null as SubmitFault | null,
    /** The exchange and our service can be asked what became of an order. */
    settle: true,
    declines: false,
    storage: true,
    owner: OWNER as string | null,
    practice: false,
    session: 'none' as 'none' | 'needed',
    /** `read`: the page knows it. `asked`: only who asks hears it. */
    frozen: null as 'read' | 'asked' | null,
    missing: [] as Allow[] | null,
    unread: [] as Allow[],
    /** Runs until it is known whether this browser may trade. */
    checking: null as Promise<void> | null,
    submits: 0,
    prompts: 0,
    asked: 0,
    /** Runs while a price is being fixed, and while an order is on its way. */
    onQuote: null as null | (() => void),
    /** How long the person takes to sign. */
    signsIn: 0,
    slips: { open: null, close: null } as OwnSlips,
    /** A service from before it took a limit of their own. */
    old: false,
    onTheWay: null as null | (() => void | Promise<void>),
  };
  const pair = { ...PAIR };
  const rows = new Map<string, Row>();
  const went: Went[] = [];
  const box = new Map<string, string>();
  const now = () => new Date().toISOString();
  const as = <T>(value: T) => ok({ venueId: 'sim', value, asOf: now() });
  const best = () => ({ symbol: pair.symbol, bid: state.bid, ask: state.ask });

  function fix(body: { owner: string; from: string; to: string; amount: string; quoteKey: string; slippageBps?: number }) {
    const side = body.from === pair.quote ? 'buy' : 'sell';
    // An older service knows nothing of their own limit and answers with its own.
    const cap = state.old ? state.cap : String(Math.min(body.slippageBps ?? Infinity, Number(state.cap)));
    const limit = dec(slippageLimit(side, best(), cap, pair.tickSize))!;
    const lot = dec(pair.lotSize)!;
    const amount = dec(body.amount)!;
    const size = side === 'buy' ? (div(amount, limit, 'floor') / lot) * lot : amount;
    if (side === 'sell' && amount % lot !== ZERO) return says('trade.convert_amount_not_on_lot', `sell in steps of ${pair.lotSize} BTC`);
    const all = side === 'sell' && size >= ((state.coin + state.kept) / lot) * lot;
    if (size <= ZERO || (!all && mul(size, limit, 'ceil') < dec(pair.minOrderNotional)!))
      return says('trade.convert_amount_too_small', 'too small: the smallest order is 10 USDC');
    const at = dec(side === 'buy' ? state.ask : state.bid)!;
    const gross = mul(size, at, 'ceil');
    const share = (value: Scaled, bps: string) => str(div(mul(value, dec(bps)!, 'ceil'), BPS, 'ceil'));
    const created = Date.now();
    const quote: ConvertQuote = {
      quoteId: body.quoteKey,
      venueId: 'sim',
      test: true,
      owner: body.owner,
      market: pair.symbol,
      side,
      from: body.from,
      to: body.to,
      spend: body.amount,
      size: str(size),
      maxCost: side === 'buy' ? str(mul(size, limit, 'ceil')) : str(size),
      bestPrice: { price: str(at), asOf: now() },
      limitPrice: str(limit),
      slippageBps: Number(cap),
      builderFee:
        side === 'buy'
          ? { kind: 'none', reason: 'buy' }
          : { kind: 'quote_asset', bps: state.ownBps, amount: { known: true, value: share(gross, state.ownBps) } },
      venueFee: {
        known: true,
        asset: side === 'buy' ? pair.base : pair.quote,
        amount: share(side === 'buy' ? size : gross, state.venueBps),
      },
      fill: { known: true, amount: str(size), averagePrice: str(at) },
      held: false,
      freshUntil: new Date(created + state.windowMs).toISOString(),
      createdAt: new Date(created).toISOString(),
      cashLeg: null,
    };
    return ok(quote);
  }

  const fresh = (quote: ConvertQuote) => Date.now() <= Date.parse(quote.freshUntil);
  const tooOld = says('trade.convert_quote_expired', 'this price was fresh until then; get a new price. Nothing was signed or sent');

  /** The exchange carries it out, at the price of this moment, and never beyond the worst one that was signed. */
  function carryOut(key: string, part: 'whole' | 'half' | 'nothing'): VenueOrder {
    const row = rows.get(key)!;
    const { quote } = row;
    const buys = quote.side === 'buy';
    const at = dec(buys ? state.ask : state.bid)!;
    const limit = dec(quote.limitPrice)!;
    const size = dec(quote.size)!;
    const lot = dec(pair.lotSize)!;
    const reaches = part !== 'nothing' && (buys ? at <= limit : at >= limit);
    const filled = !reaches ? ZERO : part === 'half' ? (size / 2n / lot) * lot : size;
    const value = mul(filled, at, buys ? 'ceil' : 'floor');
    const fee = (of: Scaled, bps: string) => div(mul(of, dec(bps)!, 'ceil'), BPS, 'ceil');
    if (buys) {
      state.dollars = sub(state.dollars, value);
      state.coin = add(state.coin, sub(filled, fee(filled, state.venueBps)));
    } else {
      state.coin = sub(state.coin, filled);
      state.dollars = add(state.dollars, sub(value, add(fee(value, state.venueBps), fee(value, state.ownBps))));
    }
    went.push({ key, side: quote.side, size: quote.size, limit: quote.limitPrice });
    row.order = {
      venueOrderId: '1',
      venueClientOrderId: venueClientOrderId('sim', key),
      symbol: pair.symbol,
      side: quote.side,
      type: 'limit',
      timeInForce: 'IOC',
      price: quote.limitPrice,
      amount: quote.size,
      filled: str(filled),
      remaining: str(sub(size, filled)),
      averagePrice: filled > ZERO ? str(at) : null,
      status: filled === size ? 'filled' : 'canceled',
      locked: '0',
      lockedAsset: pair.quote,
      reduceOnly: false,
    } as VenueOrder;
    return row.order;
  }

  const convert = {
    pairs: async () =>
      ok({
        venueId: 'sim',
        test: true,
        paused: state.paused,
        assets: ['BTC', 'USDC'],
        restricted: ['OLD'],
        cash: [],
        cashReason: null,
        pairs: state.mode ? [] : [{ ...pair }],
      }),
    quote: async (body: Parameters<typeof fix>[0]) => {
      state.asked += 1;
      const fault = state.quote;
      if (fault === 'cut') return lost;
      if (fault === 'no connection') return says('trade.wallet_connection_none', 'prove the wallet first');
      if (fault === 'too small') return says('trade.convert_amount_too_small', 'too small: the smallest order is 10 USDC');
      const kept = rows.get(`convert:${body.owner}:${body.quoteKey}`);
      if (kept && (kept.quote.from !== body.from || kept.quote.to !== body.to || kept.quote.spend !== body.amount))
        return says('trade.convert_quote_key_reused', 'this name already priced something else');
      const made = kept ? ok(kept.quote) : fix(body);
      state.onQuote?.();
      if (!made.ok) return made;
      const quote: ConvertQuote = {
        ...made.data,
        ...(fault === 'fee unknown' ? { venueFee: { known: false as const } } : {}),
        ...(fault === 'own fee unknown'
          ? { builderFee: { kind: 'quote_asset' as const, bps: state.ownBps, amount: { known: false as const } } }
          : {}),
        ...(fault === 'fill unknown' ? { fill: { known: false as const } } : {}),
        ...(fault === 'thin' ? { fill: { known: true as const, amount: pair.lotSize, averagePrice: state.ask } } : {}),
        ...(typeof fault === 'object' ? fault : {}),
      };
      rows.set(`convert:${body.owner}:${body.quoteKey}`, {
        quote: made.data,
        signed: false,
        withdrawn: false,
        refused: false,
        order: null,
      });
      return ok(quote);
    },
    accept: async ({ owner, quoteId, signer }: { owner: string; quoteId: string; signer: { role: string; address: string } }) => {
      if (state.accept === 'cut') return lost;
      if (state.accept === 'refused') return says('trade.venue_market_busy', 'another order is still waiting for its answer');
      const key = `convert:${owner}:${quoteId}`;
      const row = rows.get(key)!;
      if (!fresh(row.quote)) return tooOld;
      return ok({
        actionKey: state.accept === 'other key' ? `${key}x` : key,
        prepared: {
          venueId: state.accept === 'other exchange' ? 'other' : 'sim',
          signer: state.accept === 'other signer' ? { role: 'owner', address: '0x00000000000000000000000000000000000000ff' } : signer,
          nonce: '1',
          venueClientOrderId: state.accept === 'other order' ? '0xother' : venueClientOrderId('sim', key),
          typedData: { domain: { name: 'INTAFACED Practice' }, types: {}, primaryType: 'Agent', message: {} },
          digest: `0x${'1'.repeat(64)}`,
        },
        reused: false,
        signed: row.signed,
        lastOutcome: null,
      });
    },
    submit: async (key: string) => {
      state.submits += 1;
      const row = rows.get(key)!;
      await state.onTheWay?.();
      if (state.submit === 'cut before') return lost;
      if (row.withdrawn) return says('trade.venue_action_unknown', 'it was taken back');
      if (!row.signed && !fresh(row.quote)) return tooOld;
      const first = !row.signed;
      row.signed = true;
      if (state.submit === 'silent') return ok({ actionKey: key, outcome: { definite: false, reason: 'no answer' }, readBack: null });
      if (state.submit === 'refused') {
        row.refused = true;
        const refusal = { venueId: 'sim', code: 'insufficient_funds', detail: 'not enough USDC' };
        return ok({ actionKey: key, outcome: { definite: true, accepted: false, refusal, asOf: now() }, readBack: null });
      }
      const part = state.submit === 'half' || state.submit === 'nothing' ? state.submit : 'whole';
      // The exchange knows an order by its name: the same one never trades twice.
      const order = first ? carryOut(key, part) : row.order;
      if (state.submit === 'cut after') return lost;
      const shown = state.submit === 'blind' ? null : order;
      return ok({ actionKey: key, outcome: { definite: true, accepted: true, venueRef: '1', order: shown, asOf: now() }, readBack: null });
    },
  };
  const unread = async () => lost;
  const venue = new Proxy(
    {
      bestPrices: async () => ({
        ok: true as const,
        data: { venueId: 'sim', value: best(), asOf: now(), slippageCapBps: { known: true, value: state.cap } },
      }),
      builderFeeApproval: async () => as(state.agreed),
      orderByClientId: async (_: string, id: string) => {
        if (!state.settle) return lost;
        return as([...rows.values()].find((row) => row.order?.venueClientOrderId === id)?.order ?? null);
      },
      release: async (key: string) => {
        const row = rows.get(key);
        if (row && !row.signed) row.withdrawn = true;
        return ok({ state: row?.signed ? 'sent' : 'free' });
      },
    } as Record<string, unknown>,
    { get: (own, name) => (name in own ? own[name as string] : typeof name === 'string' && name !== 'then' ? unread : undefined) },
  );
  const api = {
    call: async (record: { name: string }, { actionKey }: { actionKey: string }) => {
      if (record.name !== 'trade.venueAction.settle' || !state.settle) return lost;
      const row = rows.get(actionKey);
      if (!row) return says('trade.venue_action_unknown', 'no such action');
      if (row.refused) return ok({ state: 'refused', detail: 'not enough USDC' });
      if (row.signed) return ok({ state: row.order ? 'accepted' : 'waiting', detail: null });
      row.withdrawn = true;
      return ok({ state: 'never_sent', detail: null });
    },
  };

  type Turn = (lock: { name: string } | null) => Promise<unknown>;
  const busy = new Set<string>();
  const locks = {
    request: async (name: string, a: Turn | { ifAvailable?: boolean }, b?: Turn) => {
      const run = b ?? (a as Turn);
      if (busy.has(name) && b && (a as { ifAvailable?: boolean }).ifAvailable) return run(null);
      while (busy.has(name)) await Promise.resolve();
      busy.add(name);
      try {
        return await run({ name });
      } finally {
        busy.delete(name);
      }
    },
  };
  const storage = {
    getItem: (k: string) => box.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (!state.storage) throw new Error('full');
      box.set(k, v);
    },
    removeItem: (k: string) => void box.delete(k),
    key: (i: number) => [...box.keys()][i] ?? null,
    get length() {
      return box.size;
    },
  };
  const status = () => ({
    venue: { id: 'sim', practice: state.practice },
    test: true,
    chainId: 1,
    tradesSignedBy: 'owner_wallet',
    builder: { address: `0x${'b'.repeat(40)}`, feeBps: '10' },
  });
  const acting = () => ({
    owner: state.owner,
    venue,
    sign: async () => {
      state.prompts += 1;
      vi.setSystemTime(Date.now() + state.signsIn);
      return state.declines ? { status: 'rejected' } : { status: 'signed', signature: '0x1' };
    },
    connect: async () => {
      state.prompts += 1;
      return { ok: true };
    },
    session: () => ({ tradesSignedBy: state.session === 'needed' ? 'session_key' : 'owner_wallet', live: null }),
    say: (words: string) => words,
  });
  const have = () => ({ dollars: state.dollars, coin: state.coin, kept: state.kept, aside: state.aside, held: state.held });
  const standing = () => ({ equity: '1000', free: '1000', marginUsed: '0' });

  /** Another tab, or the same one after a reload: nothing is shared but what the browser keeps and its locks. */
  const tab = () => {
    const orders = createOrders({ api: () => api, venue: () => venue, status, acting, box: storage, locks } as never);
    const coins = createCoins({
      slips: () => state.slips,
      convert: () => convert,
      venue: () => venue,
      status,
      acting,
      have: async () => (state.haveUnread ? { refused: 'next.error', words: 'Your balance can’t be read right now.' } : have()),
      glance: {
        limited: () => (state.mode ? { status: state.mode, pair } : null),
        pairs: () => ({
          venueId: 'sim',
          test: true,
          paused: state.paused,
          assets: ['BTC', 'USDC'],
          restricted: ['OLD'],
          cash: [],
          cashReason: null,
          pairs: state.mode ? [] : [{ ...pair }],
        }),
        have: () => (state.haveUnread ? { why: 'Your balance is still being read.' } : have()),
        around: (_: unknown, side: 'buy' | 'sell', own: string | null) => ({
          bid: state.bid,
          ask: state.ask,
          limit: slippageLimit(side, best(), capOf(own, state.cap)!, pair.tickSize),
          ...slipOf(capOf(own, state.cap), state.cap),
          depth: null,
          venueBps: state.venueBps,
          ownBps: state.ownBps,
        }),
        isCoin: (symbol: string) => !symbol.endsWith('-PERP'),
      },
      missing: () => state.missing,
      unread: () => state.unread,
      asksThem: () => false,
      mayTrade: async () => {
        await state.checking;
        return state.session !== 'needed';
      },
      isFrozen: () => state.frozen === 'read',
      frozenNow: async () => state.frozen !== null,
      offer: (what: string) => ({ words: what, start: async () => undefined }),
      turnedDown: (what: string) => state.turnedDown[what] ?? null,
      standing,
      box: storage,
      locks,
      noted: orders.lookAgain,
      // What the orders say about one that waits. How they come to it is `orders/coin.test.ts`.
      waiting: (draft: Draft): Preview => {
        if (draft.do !== 'open' || draft.kind !== 'limit') throw new Error('Only an order with a price of its own waits.');
        const problems = state.waits ? [{ field: 'price' as const, words: state.waits, weight: 'stops' as const }] : [];
        return {
          problems,
          size: '0.0025',
          value: '100',
          margin: null,
          price: draft.price ?? null,
          slippage: null,
          worst: draft.price ?? null,
          fee: '0.04',
          liquidation: { before: null, after: null },
          ifStop: null,
          ifTarget: null,
          arrives: { asset: 'BTC', amount: '0.002499' },
          before: standing(),
          after: standing(),
        };
      },
      pause: async () => undefined,
    } as never);
    return { coins, orders };
  };
  return { state, pair, rows, went, box, storage, tab, dollars: () => str(state.dollars), coin: () => str(state.coin) };
}
export type World = ReturnType<typeof world>;
