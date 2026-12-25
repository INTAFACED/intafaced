import { createPublicClient, erc20Abi, http } from 'viem';
import { HL_TESTNET_WALLET_NODE } from '../../../../tooling/scripts/local-test-venue.mjs';
import { expect } from './journey.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { venueRecord } from './venue.mjs';

// What the exchange itself says about an account, for the daily run's signing walks (signing-walk.mjs): live, asked of
// Hyperliquid's own test network and of Arbitrum Sepolia straight from this test, past our services, our adapter and our
// database, so an answer of ours can never prove a step. On the TEST venue simulator the same questions go to the
// simulator's own record. Read only, public addresses only, and no other network can be named here.
const HL_INFO = 'https://api.hyperliquid-testnet.xyz/info';
/** Circle's test USDC on Arbitrum Sepolia: what Hyperliquid's fast withdrawal pays into the wallet. */
const PAID_OUT_TOKEN = '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d';
/** Where the exchange sends USDC that leaves it for another network ("System addresses", token 0). */
const LEAVES_TO = '0x2000000000000000000000000000000000000000';

/** One question to the exchange. Asked again only while it says it is busy (429), never when it answers something unwanted. */
export async function info(body) {
  let answer;
  const ask = async () => {
    const res = await fetch(HL_INFO, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) answer = await res.json();
    return res.status;
  };
  await expect
    .poll(ask, { message: `Hyperliquid's test network answers ${body.type}`, timeout: 60_000, intervals: [5_000, 10_000] })
    .not.toBe(429);
  if (answer === undefined) throw new Error(`Hyperliquid's test network refused ${body.type}`);
  return answer;
}

const chain = createPublicClient({ transport: http(HL_TESTNET_WALLET_NODE.url), cacheTime: 0 });
const user = (owner) => owner.toLowerCase();
const coinOf = (symbol) => symbol.replace(/-PERP$/, '');
const side = (s) => (s === 'B' ? 'buy' : 'sell');

const hyperliquid = {
  live: true,
  async order(owner, cloid) {
    const said = await info({ type: 'orderStatus', user: user(owner), oid: cloid });
    if (said.status !== 'order') return null;
    const { order, status } = said.order;
    return { status, side: side(order.side), price: order.limitPx, size: order.origSz };
  },
  async openOrders(owner, symbol) {
    const all = await info({ type: 'frontendOpenOrders', user: user(owner) });
    return all
      .filter((o) => o.coin === coinOf(symbol))
      .map((o) => ({
        cloid: o.cloid,
        side: side(o.side),
        price: o.limitPx,
        size: o.sz,
        reduceOnly: o.reduceOnly,
        trigger: o.isTrigger ? { role: o.orderType.startsWith('Stop') ? 'stop_loss' : 'take_profit', price: o.triggerPx } : null,
      }));
  },
  async position(owner, symbol) {
    const state = await info({ type: 'clearinghouseState', user: user(owner) });
    const held = state.assetPositions.map((p) => p.position).find((p) => p.coin === coinOf(symbol));
    return held && toUnits(held.szi) !== 0n ? held.szi : null;
  },
  async free(owner) {
    return (await info({ type: 'clearinghouseState', user: user(owner) })).withdrawable;
  },
  /** The money that other accounts sent this one on the exchange, as it lists each: what was sent, and what it kept to open the account. */
  async arrivals(owner) {
    const moves = await info({ type: 'userNonFundingLedgerUpdates', user: user(owner), startTime: 0 });
    return moves
      .map((m) => m.delta)
      .filter((d) => d.type === 'internalTransfer' && d.destination.toLowerCase() === user(owner))
      .map((d) => ({ sent: d.usdc, kept: d.fee ?? '0' }));
  },
  /** The keys that may trade for this account now, by address. */
  async tradingKeys(owner) {
    return (await info({ type: 'extraAgents', user: user(owner) }))
      .filter((a) => a.validUntil > Date.now())
      .map((a) => a.address.toLowerCase());
  },
  /** What left the account under the nonce its wallet signed: the amount, or null when the exchange lists nothing. */
  async left(owner, nonce) {
    return (await sentUnder(owner, nonce))?.amount ?? null;
  },
  /** What the exchange itself took for letting it out, beside the amount. */
  async feeOf(owner, nonce) {
    return (await sentUnder(owner, nonce))?.fee ?? null;
  },
  /** What the wallet itself holds on Arbitrum Sepolia of the USDC a withdrawal pays, read from that chain. */
  async inWallet(owner) {
    const units = await chain.readContract({ address: PAID_OUT_TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [owner] });
    return fromUnits(units * 10n ** 12n);
  },
};

async function sentUnder(owner, nonce) {
  const moves = await info({ type: 'userNonFundingLedgerUpdates', user: user(owner), startTime: Number(nonce) - 60_000 });
  return moves.map((m) => m.delta).find((d) => d.type === 'send' && String(d.nonce) === nonce && d.destination === LEAVES_TO);
}

const simulator = {
  live: false,
  async order(owner, cloid) {
    const o = (await venueRecord(owner, '/order-by-client-id', { venueClientOrderId: cloid })).value;
    return o && { status: o.status, side: o.side, price: o.price, size: o.amount };
  },
  async openOrders(owner, symbol) {
    return (await venueRecord(owner, '/open-orders')).value
      .filter((o) => o.symbol === symbol)
      .map((o) => ({
        cloid: o.venueClientOrderId,
        side: o.side,
        price: o.price,
        size: o.remaining,
        reduceOnly: o.reduceOnly,
        trigger: o.trigger ? { role: o.trigger.role, price: o.trigger.price } : null,
      }));
  },
  async position(owner, symbol) {
    const held = (await venueRecord(owner, '/positions')).value.find((p) => p.symbol === symbol);
    return held ? `${held.side === 'short' ? '-' : ''}${held.size}` : null;
  },
  async free(owner) {
    return (await venueRecord(owner, '/balances')).value.find((b) => b.asset === 'USDC')?.free ?? '0';
  },
  async arrivals(owner) {
    return (await venueRecord(owner, '/arrivals')).value.map(({ amount, accountFee: kept = '0' }) => ({
      sent: fromUnits(toUnits(amount) + toUnits(kept)),
      kept,
    }));
  },
  async tradingKeys(owner) {
    return (await venueRecord(owner, '/agents')).value.map((a) => a.address.toLowerCase());
  },
  async left(owner, nonce) {
    return (await venueRecord(owner, '/withdrawal', { nonce })).value?.amount ?? null;
  },
  async inWallet(owner, nonce) {
    const out = nonce === undefined ? null : (await venueRecord(owner, '/withdrawal', { nonce })).value;
    return out?.status === 'done' ? fromUnits(toUnits(out.amount) - toUnits(out.networkFee.value)) : '0';
  },
};

/** The exchange `kind` runs on (hl-file-run.mjs): Hyperliquid's test network, asked directly, or the simulator. */
export function exchangeReads(kind) {
  if (kind === 'hl-testnet') return hyperliquid;
  if (kind === 'on') return simulator;
  throw new Error(`a signing walk proves what the exchange answers today, so it never runs from a recording (${kind})`);
}
