import http from 'node:http';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { compare, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  USER_VENUE_READS,
  VenueRefusalError,
  VenueWireError,
  decodeVenueWire,
  encodeVenueWire,
  refuseTestVenueOutsideTest,
  venueClientOrderId,
  type AsOf,
  type MaybeKnown,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueDepositRoute,
  type UserVenueMarketStatus,
  type UserVenueNotOffered,
  type VenueIntent,
  type VenueSignature,
  type VenueSubmitOutcome,
  type VenueSigner,
  type VenueCandleInterval,
  type VenuePrint,
  VENUE_CANDLE_INTERVALS,
} from '@intafaced/venue-contracts';
import type { TestVenueTypedData } from './signing.js';
import { loadTestInstruments } from './instruments.js';
import { TEST_VENUE_FIGURE_STALE_AFTER_MS, TestVenueSimulator, type SimMarketConfig, type WeightCaller } from './simulator.js';

/**
 * THE TEST VENUE SIMULATOR OVER LOOPBACK HTTP — one `TestVenueSimulator` as an outside process, so "venue down" is a
 * real outside failure and svc-trade reaches it the way it will reach a real venue (services/svc-trade
 * src/venue/http-user-venue.ts).
 *
 * JSON in and out, every Amount as a decimal string and every time as ISO (`encodeVenueWire`). Every route is a POST
 * with a JSON body except `GET /health` and `GET /venue`. A `VenueRefusalError` answers 422 `{ refusal }`; a body
 * that does not parse answers 400. Routes:
 *
 *   GET  /health, GET /venue                         descriptor, chain id, label TEST, and the deposit route (or null)
 *   POST /markets {account|null}, /preview {account,intent}, /prepare {account,signer,intent},
 *        /submit {prepared,signature}, /balances|/open-orders|/positions|/agents {account},
 *        /order-history {account}, /order-by-client-id {account,venueClientOrderId}, /fills {account,since}, /withdrawal {account,nonce}, /deposits {account}, /deposit-routes {},
 *        /builder-fee-approval {account,builder}, /builder-totals {builder}, /builder-claims {builder},
 *        /builder-account-mode {builder}   the address's account mode and the mode required to accrue builder fees
 *        /leverage {account,symbol}, /leverage-change {account,symbol,leverageBps,marginMode},
 *        /isolated-margin {account,symbol}, /margin-change {account,nonce}, /account-summary {account}, /account-history {account,range}, /account-mode {account}, /vaults, /vault-holdings {account}, /book {symbol,depth},
 *        /position-mode {account,symbol}   the position mode the account holds one perpetual in (J-derivatives-05 #3)
 *        /fee-status {account?}   the published fee tiers, and with an account its tier, counted volume and rates
 *        /sub-accounts {account}, /transfer {account,nonce}   (UserVenueSubAccountReads, on the main account)
 *        /market-margin {account,symbol}                  the owner's balance in a market deployer's own margin account
 *        /settlements {account,since}                     the account's settlements in a deployer's halt or a split
 *        /scheduled-cancel {account}                      the account's scheduled cancel (J-cex-spot-07): its time and last firing
 *        /liquidation-status {account,symbol}, /liquidations {account,since}, /deleverages {account,since}   (J-derivatives-07)
 *        /insurance-fund {}, /adl-rules {}, /liquidation-alerts {symbol|null,limit}   public, no account
 *   TEST controls (never part of UserVenue):
 *   POST /test/deposit {account,asset,amount,depositRef}   idempotent by depositRef
 *   POST /test/deposit-route {asset, route: {network,how} | null}   the venue's route for an asset its bridge does not take
 *        /test/deficit {account,asset,amount,lossRef}     a loss past margin booked as a deficit: the balance may go below zero
 *        /test/stake {account,asset,amount,stakeRef}      a TEST stake: free into locked, reported in the balance's lockedBy.staked
 *        /test/switches {venueDown?,unlistPerpetuals?,declaredAgentPermissionReach?,amendsInPlace?,movesTriggersInPlace?,cancelsPerAction?,scheduledCancelMinLeadMs?,tradesSignedBy?,withdrawalFee?,networkFee?,withdrawalArrivalSeconds?,withdrawalsHeld?,depositExplorerTxUrl?,otherFeesUnpublished?,builderModeRequirementUnpublished?,crossTiersUnpublished?}   each fee a MaybeKnown<Amount>
 *        /test/account-mode {account,mode?,actionsToday?,unreported?,refuseSwitch?}   the account's mode (J-derivatives-29),
 *                                                         the day's action count, the mode withheld from reads, a mode
 *                                                         switch the venue refuses with that reason (null: takes it)
 *        /staking, /staking-account {account}             the venue's staking terms, and one account's staking (J-cex-spot-21)
 *        /test/staking-published {rewardRate?,tiers?}     the venue withholds its staking reward rate or discount tiers, or publishes them again
 *        /test/staking {account,passLockUp?,passQueue?,reward?,fillPending?}   one account's staking, moved as the venue's
 *                                                         clock or the venue would (a lock-up passed, the queue arrived, a
 *                                                         reward paid, withdrawals queued up to the venue's limit)
 *        /test/vault-lockup {account,vault}               the venue's clock passes one account's lock-up in one vault
 *                                                         (J-derivatives-31 #5); every other position keeps its own
 *        /test/account-switches {owner,down?,loseAnswers?,dropAnswers?,failAfterSend?,failBeforeApply?,submitDelayMs?,holdAccountReads?,refuseTriggerMoves?,refuseClose?}   one owner's account only, so a journey can
 *                                                         take the venue away from its own person and no one else's:
 *                                                         `down` refuses every call on that owner's account venue_down
 *                                                         (and the read of its account mode as a builder);
 *                                                         `loseAnswers` applies the next N submits and answers each
 *                                                         `definite: false` (timeout); `dropAnswers` answers the next N
 *                                                         submits `definite: false` (timeout) and applies none of them;
 *                                                         `failAfterSend` applies the next N
 *                                                         submits and answers each HTTP 500; `failBeforeApply` answers the
 *                                                         next N submits HTTP 500 and applies nothing (a venue at its
 *                                                         request limit: the answer is lost and the order rests as it
 *                                                         was); `submitDelayMs` holds each submit
 *                                                         that long (at most 30 s) before the venue applies it;
 *                                                         `holdAccountReads` holds `/positions` and `/open-orders` reads
 *                                                         for this owner until switched back to `false`, stamping `asOf`
 *                                                         on release (and reports currently waiting counts in `heldReads`;
 *                                                         J-derivatives-33 #3);
 *                                                         `refuseTriggerMoves` (the venue's reason, or null) refuses each
 *                                                         move of a resting stop or take profit, nothing moved: in place,
 *                                                         or the new order placed for one (its client order key
 *                                                         `trigger-move:`) where the venue moves none in place;
 *                                                         `refuseClose` {symbol,reason} refuses every reduce-only order
 *                                                         on that market definitely, in the reason's words, applying
 *                                                         nothing (null: takes them again; J-derivatives-33 #4)
 *        /test/requests {owner?}                          count of non-`/test/` requests the TEST venue received (whole
 *                                                         venue, or one owner), with `writes` (`/preview`, `/prepare`,
 *                                                         `/submit`) separated from reads; counts rejected and malformed
 *                                                         sends too
 *        /test/settle-withdrawals [{account,nonce}]: every pending withdrawal (or only that one) is done
 *        /test/set-mark {symbol,price}   the mark moves; a trigger order it crosses fires
 *        /test/set-index {symbol,price}                   a perpetual's TEST index (oracle) price, as the venue publishes it
 *        /test/market-triggers {symbol,sources}           the prices a perpetual's trigger orders may be judged on ([]: none)
 *        /test/attached-exits {symbol,on}                 whether the venue links an exit to its entry on that market
 *        /test/pull-ladder {symbol,side: 'bid'|'ask'}     the TEST makers cancel that side of the market's seeded ladder
 *        /test/ladder-mid {symbol,price}               the TEST makers rest that market's seeded ladder again around price (its mid)
 *        /test/builder-claim {builder}                     the builder claims every unclaimed builder fee into its own account
 *        /test/fills {since}                              every account's fills since a time, with its account
 *        /test/history-kept {symbol,fillsFrom?,candlesFrom?}   the venue keeps that market's fills (every account's) or its
 *                                                         candles only from that time on, as a venue keeps a bounded
 *                                                         history (Hyperliquid: the newest 10,000 fills, 5,000 candles);
 *                                                         null keeps all again (J-portfolio-18 #3 #7)
 *        /test/seed                                       TEST makers rest a two-sided ladder on BTC-USDC, BTC-PERP, ETH-PERP, XAU-PERP,
 *                                                         XSTK-PERP and XSTD-PERP
 *        /test/lose-answers {account,count}               the account's next `count` submits apply, answer not definite
 *        /test/expire-agent {account,agentAddress}        the agent's expiry passes now (it stays listed, expired)
 *        /test/market-status {symbol,status}             the market's own state: trading|halted|cancel_only|delisted|null
 *        /test/market-limits {symbol,maxOrderQty?,maxOrderNotional?,minOrderNotional?,priceBandBps?,maxOpenOrders?}
 *                                                         decimal strings (the cap a whole number), or null for "not
 *                                                         reported"; a key left out keeps that rule
 *        /test/market-fees {symbol,makerFeeBps,takerFeeBps}   decimal bps, or null for "not published"; a spot maker rate
 *                                                         below zero is the venue's rebate (J-cex-spot-10 #4)
 *        /test/fee-tier-update {owner}                     the venue's next update of that owner's fee tier, from its fills
 *        /test/market-add {symbol,baseAsset,quoteAsset,maxOrderQty,maxOrderNotional,minOrderNotional?,priceBandBps?,
 *                          maxOpenOrders?,assetClass?}   one more TEST cash spot market, tick 0.1, lot 0.001, no ladder,
 *                                                         TEST_SPOT_RULES unless named (null: not published); refused
 *                                                         if already listed; `assetClass` 'crypto'|'equity' is the class
 *                                                         the venue publishes for it (unset: none)
 *        /test/feed {symbol,state: 'live'|'stale'}        an oracle market's feed goes stale (the oracle stops) or live
 *        /test/session {symbol,state: 'open'|'off_hours',published?}  a stock perpetual's home market closes (the
 *                                                         venue's off-hours mode applies) or opens again; `published:
 *                                                         false` publishes none of its off-hours words, `true` all again
 *        /test/market-leverage {symbol,maxLeverageBps}    the most leverage the venue now allows on a perpetual
 *        /test/open-interest-cap {symbol,capSize}         the deployer's cap on a market's open interest (base units, or null)
 *        /test/deployer-halt {symbol}                     the deployer halts the market: orders cancelled, positions settled
 *                                                         at the mark; /test/market-status trading resumes it
 *        /test/insurance-fund {published}                 the venue publishes its TEST insurance fund, or none (it still runs it)
 *        /test/adl-rules {version,text} | {published: false}   the auto-deleveraging rules the venue publishes now, or none
 *        /test/deleverage {account,symbol,price}          the venue's auto-deleveraging closes that account's position at price
 *        /test/split {symbol,ratio}                       a TEST split: orders cancelled, positions settled at the mark, the
 *                                                         market reopened at once with its mark divided by the ratio
 *
 * TEST ONLY: `startTestVenueServer` refuses to start unless APP_ENV is exactly `dev` or `test`, and binds loopback.
 */

import { TEST_SPOT_RULES } from './instruments/shared.js';
export { TEST_SPOT_RULES };

const rates = (maker: string, taker: string) =>
  ({
    makerFeeBps: { known: true, value: parseAmount(maker) },
    takerFeeBps: { known: true, value: parseAmount(taker) },
  }) as const;

/**
 * The TEST venue's published fee tiers (J-cex-spot-10 #2 #6), counted on 30 days of the account's own fills in USDC. The
 * base tier names the BTC markets' published rates; an account the venue placed in the base tier pays each market's own.
 * The venue moves an account only at its next update (`/test/fee-tier-update`), as Hyperliquid updates tiers daily. Every
 * figure is TEST.
 */
export const TEST_VENUE_FEE_TIERS = {
  tiers: [
    { name: 'TEST base', fromVolume: parseAmount('0'), spot: rates('1', '3.5'), perpetual: rates('1.5', '4.5') },
    { name: 'TEST tier 1', fromVolume: parseAmount('100000'), spot: rates('0.8', '3'), perpetual: rates('1.2', '4') },
    { name: 'TEST tier 2', fromVolume: parseAmount('1000000'), spot: rates('0.5', '2.5'), perpetual: rates('1', '3.5') },
  ],
  volumeAsset: 'USDC',
  volumeDays: 30,
};

/**
 * The stack's TEST markets, one file each in `./instruments/` (instruments.ts), in file-name order: BTC-USDC cash spot,
 * the BTC-PERP perpetual, ETH-USDC cash spot with no ladder (a market the venue lists that INTAFACED has not reviewed:
 * J-cex-spot-16), and each journey's own TEST perpetual, its file naming the journey. Every figure and word is TEST.
 */
export const TEST_INSTRUMENTS = await loadTestInstruments();
export const TEST_VENUE_MARKETS: readonly SimMarketConfig[] = TEST_INSTRUMENTS.map((i) => i.market);

/** The markets `seed` rests a ladder on, each around its own price (SEED_LADDERS): those whose file names a ladder. */
const LADDER_SYMBOLS: ReadonlySet<string> = new Set(TEST_INSTRUMENTS.filter((i) => i.ladder).map((i) => i.market.symbol));
const MARKET_STATUSES: ReadonlySet<string> = new Set(['trading', 'limit_only', 'halted', 'cancel_only', 'delisted']);

/**
 * The ladder `seed` rests on each market, five levels a side, around the market's own price: BTC around 60000, 10 apart,
 * 1 BTC each; XAU-PERP around its oracle price 2650, 0.5 apart, 1 XAU each; XSTK-PERP around its feed price 200, 0.1
 * apart, 1 XSTK each. TEST.
 */
const SEED_LEVELS = 5;
/** Each level's size, in the market's base asset, unless `seedTestVenue` is given its own `levelSize`. TEST. */
const SEED_SIZE = '1';
const SEED_LADDERS: Readonly<Record<string, { mid: Amount; step: Amount }>> = Object.fromEntries(
  TEST_INSTRUMENTS.flatMap((i) => (i.ladder ? [[i.market.symbol, i.ladder]] : [])),
);

/** A TEST key derived from a public name. It holds nothing anywhere but the simulator's memory. */
function testMakerKey(name: string) {
  let key = makerKeys.get(name);
  if (!key) {
    key = privateKeyToAccount(keccak256(toHex(`intafaced TEST venue maker ${name}`)));
    makerKeys.set(name, key);
  }
  return key;
}
/** Each TEST maker's key, derived once: deriving it is a curve multiplication, and every maker action asked for it. */
const makerKeys = new Map<string, ReturnType<typeof privateKeyToAccount>>();

export interface TestVenueHttpOptions {
  readonly sim: TestVenueSimulator;
  /**
   * Where a wallet sends a token to fund its venue account on the TEST chain (chain-deposits.ts), or null when none. Its
   * chain sender pays a withdrawal from that address on the route's chain, so `GET /venue` names the route's chain as
   * where the venue pays a withdrawal (`withdrawalChainId`), and none with no route.
   */
  readonly deposit?: UserVenueDepositRoute | null;
}

type Answer = readonly [status: number, body: unknown];

function account(body: Record<string, unknown>): UserVenueAccount {
  const a = body.account as UserVenueAccount | undefined;
  if (!a || typeof a.owner !== 'string' || typeof a.venueId !== 'string') throw new VenueWireError('account is required');
  return { venueId: a.venueId, owner: a.owner.toLowerCase(), subAccount: a.subAccount ?? null };
}

/** A read's `since`: an ISO time. */
function sinceOf(body: Record<string, unknown>): Date {
  const since = body.since;
  if (!(since instanceof Date)) throw new VenueWireError('since is required (an ISO time)');
  return since;
}

/** A market read's `limit`: a whole number from 1 to 500. */
function readLimit(body: Record<string, unknown>): number {
  const limit = body.limit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 500)
    throw new VenueWireError('limit is a whole number from 1 to 500');
  return limit;
}

/** A candle read's `limit` and optional times: either a plain limit (1..720) or `{ limit, since?, openBefore? }`. */
function readCandleQuery(body: Record<string, unknown>): { readonly limit: number; readonly since?: Date; readonly openBefore?: Date } {
  const raw = 'query' in body ? body.query : body;
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1 || raw > 720) throw new VenueWireError('limit is a whole number from 1 to 720');
    return body.since === undefined ? { limit: raw } : { limit: raw, since: sinceOf(body) };
  }
  if (!raw || typeof raw !== 'object') throw new VenueWireError('limit is a whole number from 1 to 720');
  const limit = 'limit' in raw ? raw.limit : undefined;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 720)
    throw new VenueWireError('limit is a whole number from 1 to 720');
  const time = (name: 'since' | 'openBefore', value: unknown) => {
    if (value === undefined) return {};
    if (!(value instanceof Date)) throw new VenueWireError(`${name} must be an ISO time`);
    return { [name]: value };
  };
  return {
    limit,
    ...time('since', 'since' in raw ? raw.since : undefined),
    ...time('openBefore', 'openBefore' in raw ? raw.openBefore : undefined),
  };
}

/** A decoded wire amount (the request's `amount` fields arrive as bigints): required. */
function amountIn(body: Record<string, unknown>): Amount {
  const v = body.amount;
  if (typeof v !== 'bigint') throw new VenueWireError('amount is required (a decimal string)');
  return v;
}

function str(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  if (typeof v !== 'string' || v.trim() === '') throw new VenueWireError(`${key} is required`);
  return v;
}

/** A fee switch: `{ known: false }`, or `{ known: true, value: <decimal string> }` (decoded to an Amount). */
function maybeKnownAmount(raw: unknown, key: string): MaybeKnown<Amount> {
  const v = raw as { known?: unknown; value?: unknown } | null;
  if (v && v.known === false) return { known: false };
  if (v && v.known === true && typeof v.value === 'bigint' && v.value >= 0n) return { known: true, value: v.value as Amount };
  throw new VenueWireError(`${key} must be { known: false } or { known: true, value: "<decimal>" }`);
}

/** Signs and submits as a TEST maker. A refusal or a lost answer stops the seed loudly. */
async function makerRun(sim: TestVenueSimulator, name: string, intent: VenueIntent): Promise<void> {
  const key = testMakerKey(name);
  const owner = key.address.toLowerCase();
  const acct: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  const signer: VenueSigner = { role: 'owner', address: owner };
  const prepared = await sim.prepare(acct, signer, intent);
  const typed = prepared.typedData as TestVenueTypedData;
  const signature = await key.signTypedData({
    domain: typed.domain,
    types: typed.types,
    primaryType: typed.primaryType,
    message: typed.message,
  });
  const outcome = await sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner });
  if (!outcome.definite || !outcome.accepted)
    throw new Error(`TEST seed: ${name} ${intent.kind} was not accepted: ${JSON.stringify(encodeVenueWire(outcome))}`);
}

/** One TEST maker action as `/test/ladder-mid` makes it: applied at once, unsigned (`testApplyUnsigned`). */
async function makerQuick(sim: TestVenueSimulator, name: string, intent: VenueIntent): Promise<void> {
  const owner = testMakerKey(name).address.toLowerCase();
  const acct: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  const outcome = sim.testApplyUnsigned(acct, { role: 'owner', address: owner }, intent);
  if (!outcome.definite || !outcome.accepted)
    throw new Error(`TEST ladder move: ${name} ${intent.kind} was not accepted: ${JSON.stringify(encodeVenueWire(outcome))}`);
}

/** How a TEST maker's action is sent: signed as any trader's (`makerRun`), or at once (`makerQuick`). */
type MakerAct = typeof makerRun;

/** A market's ladder mid moved by `/test/ladder-mid`, so a later `/test/seed` rests it around the same price. */
const ladderMids = new WeakMap<TestVenueSimulator, Map<string, Amount>>();

/**
 * Each seeded order's client key by its venue client order id, and the highest `again-N` each level has reached, so a
 * ladder move finds its own orders at once rather than deriving a thousand candidate ids a cancel: the desk bench times
 * a subscriber's book from the move, so the move itself is kept quick.
 */
const seededKeys = new WeakMap<TestVenueSimulator, { byId: Map<string, string>; again: Map<string, number> }>();
function seededKeysOf(sim: TestVenueSimulator) {
  let keys = seededKeys.get(sim);
  if (!keys) {
    keys = { byId: new Map(), again: new Map() };
    seededKeys.set(sim, keys);
  }
  return keys;
}

/** A seeded key's venue client order id, hashed once per simulator and key: a ladder move asks for each a few times. */
const cloids = new WeakMap<TestVenueSimulator, Map<string, string>>();
function cloidOf(sim: TestVenueSimulator, clientOrderKey: string): string {
  let byKey = cloids.get(sim);
  if (!byKey) {
    byKey = new Map();
    cloids.set(sim, byKey);
  }
  let id = byKey.get(clientOrderKey);
  if (id === undefined) {
    id = venueClientOrderId(sim.venue.id, clientOrderKey);
    byKey.set(clientOrderKey, id);
  }
  return id;
}

/** The ladder size each simulator was first seeded with, so `/test/seed` puts back the same ladder. */
const seededLevelSize = new WeakMap<TestVenueSimulator, string>();

/**
 * `symbols` limits it to those markets (a ladder move rests only its own); a level's search for its next client key
 * starts at the highest `again-N` it reached, since every key below that is spent.
 *
 * Fund two TEST makers and rest a two-sided ladder (`levelSize` of the base asset a level, default 1) on every market (one maker a side: the simulator offers opening
 * orders on one side of a perpetual per account). Idempotent: deposits by ref, orders by client key, so a second seed
 * adds nothing and a ladder level that was taken is not put back.
 */
export async function seedTestVenue(
  sim: TestVenueSimulator,
  opts: { readonly levelSize?: string; readonly symbols?: ReadonlySet<string>; readonly act?: MakerAct } = {},
): Promise<{ makers: readonly string[]; orders: number }> {
  const keys = seededKeysOf(sim);
  const act = opts.act ?? makerRun;
  const size = opts.levelSize ?? seededLevelSize.get(sim) ?? SEED_SIZE;
  seededLevelSize.set(sim, size);
  const levelSize = parseAmount(size);
  const makers = { bid: 'bid', ask: 'ask' } as const;
  let orders = 0;
  for (const side of ['bid', 'ask'] as const) {
    const name = makers[side];
    const owner = testMakerKey(name).address.toLowerCase();
    const acct: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
    sim.deposit(acct, 'USDC', parseAmount('100000000'), `seed:${name}:USDC`);
    sim.deposit(acct, 'BTC', parseAmount('1000'), `seed:${name}:BTC`);
    for (const market of TEST_VENUE_MARKETS) {
      if (!LADDER_SYMBOLS.has(market.symbol)) continue;
      if (opts.symbols && !opts.symbols.has(market.symbol)) continue;
      if (market.kind === 'perpetual') {
        const lev = await sim.leverage(acct, market.symbol);
        if (!lev.value)
          await act(sim, name, {
            kind: 'update_leverage',
            symbol: market.symbol,
            leverageBps: 100_000,
            // Each market's own first mode: isolated, or cross where the market takes cross alone (XCRS-PERP).
            marginMode: market.marginModes[0] ?? 'isolated',
          });
        // A market with its deployer's own margin account is margined there: the maker moves TEST collateral in, signed.
        if (market.marginAccount) {
          const margin = await sim.marketMargin(acct, market.symbol);
          if (margin.value.free < parseAmount('100000'))
            await act(sim, name, {
              kind: 'market_margin_transfer',
              symbol: market.symbol,
              direction: 'into_market',
              asset: market.marginAccount.collateralAsset,
              amount: parseAmount('1000000'),
              moveKey: `market-margin:test-maker-${name}:seed:${market.symbol}`,
            });
        }
      }
      const ladder = SEED_LADDERS[market.symbol];
      if (!ladder) throw new Error(`TEST seed: no ladder for ${market.symbol}`);
      const mid = ladderMids.get(sim)?.get(market.symbol) ?? ladder.mid;
      for (let level = 1; level <= SEED_LEVELS; level += 1) {
        const offset = ladder.step * BigInt(level);
        const price = side === 'bid' ? mid - offset : mid + offset;
        // A level the maker still rests is kept. One the venue cancelled (a deployer's halt, a split) rests again under a
        // new key, since a client order id names one order for good.
        const base = `order:test-maker-${name}:seed:${market.symbol}:${level}`;
        const from = keys.again.get(base) ?? 0;
        let clientOrderKey = from === 0 ? base : `${base}:again-${from}`;
        for (let again = from + 1; ; again += 1) {
          const seen = (await sim.orderByClientId(acct, cloidOf(sim, clientOrderKey))).value;
          if (!seen || seen.status === 'open' || seen.status === 'partially_filled') break;
          clientOrderKey = `${base}:again-${again}`;
          keys.again.set(base, again);
        }
        const resting = (await sim.orderByClientId(acct, cloidOf(sim, clientOrderKey))).value;
        if (resting) continue;
        const intent: PlaceUserOrderIntent = {
          kind: 'place_order',
          symbol: market.symbol,
          side: side === 'bid' ? 'buy' : 'sell',
          type: 'limit',
          amount: levelSize,
          price,
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey,
          builderFee: null,
        };
        await act(sim, name, intent);
        keys.byId.set(cloidOf(sim, clientOrderKey), clientOrderKey);
        orders += 1;
      }
    }
  }
  return { makers: [testMakerKey('bid').address.toLowerCase(), testMakerKey('ask').address.toLowerCase()], orders };
}

/**
 * TEST control: the TEST makers cancel both sides of a market's seeded ladder and rest it again around `mid`, so a book
 * follows a TEST mark that moved far (a fill no longer has to cross the old prices). The makers' cancels and orders are
 * applied at once, unsigned, and the book changes once for the whole move (`holdBookMoves`). `/test/seed` keeps the new
 * mid until it is moved again.
 */
export async function moveTestLadder(sim: TestVenueSimulator, symbol: string, mid: Amount): Promise<number> {
  if (!LADDER_SYMBOLS.has(symbol)) throw new VenueWireError(`${symbol} has no TEST ladder`);
  if (compare(mid, ZERO) <= 0) throw new VenueWireError('price must be above zero');
  return sim.holdBookMoves(async () => {
    await pullLadder(sim, { symbol, side: 'bid', act: makerQuick });
    await pullLadder(sim, { symbol, side: 'ask', act: makerQuick });
    const mids = ladderMids.get(sim) ?? new Map<string, Amount>();
    mids.set(symbol, mid);
    ladderMids.set(sim, mids);
    return (await seedTestVenue(sim, { symbols: new Set([symbol]), act: makerQuick })).orders;
  });
}

/**
 * TEST control: the TEST makers cancel their seeded ladder on one side of a market (`bid`: every resting buy), so an
 * order that needs the other side finds no one; `/test/seed` rests it again. Signed cancels, as any trader's.
 */
export async function pullTestLadder(sim: TestVenueSimulator, symbol: string, side: 'bid' | 'ask'): Promise<number> {
  return pullLadder(sim, { symbol, side, act: makerRun });
}

async function pullLadder(
  sim: TestVenueSimulator,
  pull: { readonly symbol: string; readonly side: 'bid' | 'ask'; readonly act: MakerAct },
): Promise<number> {
  const { symbol, side, act } = pull;
  if (!LADDER_SYMBOLS.has(symbol)) throw new VenueWireError(`${symbol} has no TEST ladder`);
  const owner = testMakerKey(side).address.toLowerCase();
  const acct: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  let pulled = 0;
  for (const order of (await sim.openOrders(acct)).value) {
    if (order.symbol !== symbol || order.venueClientOrderId === null) continue;
    const key =
      seededKeysOf(sim).byId.get(order.venueClientOrderId) ??
      [...Array(SEED_LEVELS).keys()]
        .map((i) => `order:test-maker-${side}:seed:${symbol}:${i + 1}`)
        // A level rested again after each move or pull (`seedTestVenue`), up to 200 times in one stack's life.
        .flatMap((base) => [base, ...[...Array(200).keys()].map((n) => `${base}:again-${n + 1}`)])
        .find((k) => venueClientOrderId(sim.venue.id, k) === order.venueClientOrderId);
    if (!key) continue;
    await act(sim, side, { kind: 'cancel_order', symbol, clientOrderKey: key });
    pulled += 1;
  }
  return pulled;
}

/** One owner's TEST switches (`/test/account-switches`). Kept per simulator, never part of UserVenue. */
export interface AccountSwitches {
  down: boolean;
  /**
   * The account's balance and position figures (b2 change 6): `live` (the default) sends each read with the venue's time
   * now; `stale` sends it with a time older than the venue's declared limit (`TEST_VENUE_FIGURE_STALE_AFTER_MS`);
   * `unknown` sends it with no time, so every figure reads "not known", never known at our read time.
   */
  figures: 'live' | 'stale' | 'unknown';
  loseAnswers: number;
  /** The next N submits are answered `definite: false` (timeout) and never applied: the request never reached the venue. */
  dropAnswers: number;
  failAfterSend: number;
  /** The next N submits are answered HTTP 500 with nothing applied: the answer is lost and nothing changed. */
  failBeforeApply: number;
  submitDelayMs: number;
  /**
   * Holds `/positions` and `/open-orders` reads for this owner until switched back to `false` (J-derivatives-33 #3),
   * so a journey can verify the app waits for the venue's read-back before reporting "All clear".
   */
  holdAccountReads: boolean;
  /**
   * The venue's reason for refusing every move of a resting stop or take profit on this account (`move_trigger`, or the
   * new order placed for a move under a `trigger-move:` key where none moves in place; J-derivatives-32 #4), answered as
   * its definite refusal with nothing moved; null (the default) takes each move.
   */
  refuseTriggerMoves: string | null;
  /** Every reduce-only order on `symbol` is refused definitely with `reason`, applying nothing; null takes them. */
  refuseClose: { symbol: string; reason: string } | null;
}

const ACCOUNT_SWITCHES = new WeakMap<TestVenueSimulator, Map<string, AccountSwitches>>();

type HeldAccountReadPath = '/positions' | '/open-orders';
interface HeldAccountRead {
  readonly path: HeldAccountReadPath;
  readonly release: () => void;
}
/** Safety ceiling for a held account read, so a crashed caller never leaks an open request forever. */
const HOLD_ACCOUNT_READ_MAX_MS = 30_000;
const HELD_ACCOUNT_READS = new WeakMap<TestVenueSimulator, Map<string, Set<HeldAccountRead>>>();

function heldAccountReadsOf(sim: TestVenueSimulator, owner: string): Set<HeldAccountRead> {
  const byOwner = HELD_ACCOUNT_READS.get(sim) ?? new Map<string, Set<HeldAccountRead>>();
  HELD_ACCOUNT_READS.set(sim, byOwner);
  const key = owner.toLowerCase();
  const set = byOwner.get(key) ?? new Set<HeldAccountRead>();
  byOwner.set(key, set);
  return set;
}

function holdAccountRead(sim: TestVenueSimulator, owner: string, path: HeldAccountReadPath): Promise<void> {
  return new Promise<void>((resolve) => {
    const set = heldAccountReadsOf(sim, owner);
    const entry: HeldAccountRead = {
      path,
      release: () => {
        clearTimeout(ceiling);
        set.delete(entry);
        resolve();
      },
    };
    const ceiling = setTimeout(entry.release, HOLD_ACCOUNT_READ_MAX_MS);
    ceiling.unref();
    set.add(entry);
  });
}

function releaseAccountReads(sim: TestVenueSimulator, owner: string): void {
  const set = HELD_ACCOUNT_READS.get(sim)?.get(owner.toLowerCase());
  if (!set) return;
  for (const entry of set) entry.release();
}

function heldReadCounts(sim: TestVenueSimulator, owner: string): { positions: number; openOrders: number } {
  const set = HELD_ACCOUNT_READS.get(sim)?.get(owner.toLowerCase());
  if (!set) return { positions: 0, openOrders: 0 };
  let positions = 0;
  let openOrders = 0;
  for (const entry of set) {
    if (entry.path === '/positions') positions += 1;
    else openOrders += 1;
  }
  return { positions, openOrders };
}

const VENUE_WRITE_PATHS: ReadonlySet<string> = new Set(['/preview', '/prepare', '/submit']);

interface VenueRequestCounts {
  readonly byPath: Map<string, number>;
  readonly byOwner: Map<string, Map<string, number>>;
}

const REQUEST_COUNTS = new WeakMap<TestVenueSimulator, VenueRequestCounts>();

function requestCountsOf(sim: TestVenueSimulator): VenueRequestCounts {
  let counts = REQUEST_COUNTS.get(sim);
  if (!counts) {
    counts = { byPath: new Map(), byOwner: new Map() };
    REQUEST_COUNTS.set(sim, counts);
  }
  return counts;
}

function recordRequest(sim: TestVenueSimulator, path: string, owner: string | null): void {
  const counts = requestCountsOf(sim);
  if (owner === null) {
    counts.byPath.set(path, (counts.byPath.get(path) ?? 0) + 1);
    return;
  }
  let own = counts.byOwner.get(owner);
  if (!own) {
    own = new Map();
    counts.byOwner.set(owner, own);
  }
  own.set(path, (own.get(path) ?? 0) + 1);
}

function summarizeRequests(map: ReadonlyMap<string, number>): { count: number; writes: number; byPath: Record<string, number> } {
  let count = 0;
  let writes = 0;
  const byPath: Record<string, number> = {};
  for (const [path, n] of map) {
    byPath[path] = n;
    count += n;
    if (VENUE_WRITE_PATHS.has(path)) writes += n;
  }
  return { count, writes, byPath };
}

function switchesOf(sim: TestVenueSimulator, owner: string): AccountSwitches | null {
  return ACCOUNT_SWITCHES.get(sim)?.get(owner.toLowerCase()) ?? null;
}

/** A balance or position read with the venue's time as the account's `figures` switch says (b2 change 6). */
function figuresAsSwitched<T>(sim: TestVenueSimulator, owner: string, read: AsOf<T>): AsOf<T> {
  const mode = switchesOf(sim, owner)?.figures ?? 'live';
  if (mode === 'live') return read;
  if (mode === 'unknown') return { ...read, reportedAt: null };
  return { ...read, reportedAt: new Date(read.asOf.getTime() - 2 * TEST_VENUE_FIGURE_STALE_AFTER_MS) };
}

/** The owner a request acts on: its `account`, or the prepared action's account on a submit. */
function ownerOf(body: Record<string, unknown>): string | null {
  const a = (body.account ?? (body.prepared as { account?: unknown } | undefined)?.account) as { owner?: unknown } | undefined;
  return a && typeof a.owner === 'string' ? a.owner.toLowerCase() : null;
}

function setAccountSwitches(
  sim: TestVenueSimulator,
  body: Record<string, unknown>,
): AccountSwitches & { owner: string; heldReads: { positions: number; openOrders: number } } {
  const owner = str(body, 'owner').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(owner)) throw new VenueWireError('owner must be a 0x address');
  const all = ACCOUNT_SWITCHES.get(sim) ?? new Map<string, AccountSwitches>();
  ACCOUNT_SWITCHES.set(sim, all);
  const s = all.get(owner) ?? {
    down: false,
    figures: 'live',
    loseAnswers: 0,
    dropAnswers: 0,
    failAfterSend: 0,
    failBeforeApply: 0,
    submitDelayMs: 0,
    holdAccountReads: false,
    refuseTriggerMoves: null,
    refuseClose: null,
  };
  if (body.figures !== undefined) {
    if (body.figures !== 'live' && body.figures !== 'stale' && body.figures !== 'unknown') {
      throw new VenueWireError("figures is 'live', 'stale' or 'unknown'");
    }
    s.figures = body.figures;
  }
  if (body.down !== undefined) {
    if (typeof body.down !== 'boolean') throw new VenueWireError('down is true or false');
    s.down = body.down;
  }
  if (body.holdAccountReads !== undefined) {
    if (typeof body.holdAccountReads !== 'boolean') throw new VenueWireError('holdAccountReads is true or false');
    s.holdAccountReads = body.holdAccountReads;
    if (!s.holdAccountReads) releaseAccountReads(sim, owner);
  }
  const whole = (k: 'loseAnswers' | 'dropAnswers' | 'failAfterSend' | 'failBeforeApply' | 'submitDelayMs', max: number) => {
    const v = body[k];
    if (v === undefined) return;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max) throw new VenueWireError(`${k} is a whole number 0 to ${max}`);
    s[k] = v;
  };
  whole('loseAnswers', 100);
  whole('dropAnswers', 100);
  whole('failAfterSend', 100);
  whole('failBeforeApply', 100);
  whole('submitDelayMs', 30_000);
  if (body.refuseTriggerMoves !== undefined) {
    const why = body.refuseTriggerMoves;
    if (why !== null && (typeof why !== 'string' || why.trim() === '' || why.length > 300))
      throw new VenueWireError('refuseTriggerMoves is the venue reason in words (1 to 300 characters), or null');
    s.refuseTriggerMoves = why;
  }
  if (body.refuseClose !== undefined) s.refuseClose = refuseCloseOf(body.refuseClose);
  all.set(owner, s);
  return { owner, ...s, heldReads: heldReadCounts(sim, owner) };
}

/** A field of a JSON object, or undefined. */
const field = (value: unknown, key: string): unknown => (value !== null && typeof value === 'object' ? Reflect.get(value, key) : undefined);

/** A `refuseClose` switch as sent: `{ symbol, reason }`, or null to take closes again. */
function refuseCloseOf(raw: unknown): AccountSwitches['refuseClose'] {
  if (raw === null) return null;
  const symbol = field(raw, 'symbol');
  const reason = field(raw, 'reason');
  if (typeof symbol !== 'string' || typeof reason !== 'string' || reason.trim() === '')
    throw new VenueWireError('refuseClose is { symbol, reason } or null');
  return { symbol, reason };
}

/** The venue's definite refusal of a submitted reduce-only order on the switched market (`refuseClose`); null for any other. */
function closeRefusal(
  sim: TestVenueSimulator,
  body: Record<string, unknown>,
  refuse: { symbol: string; reason: string },
): VenueSubmitOutcome | null {
  const intent = field(body.prepared, 'intent');
  if (field(intent, 'kind') !== 'place_order' || field(intent, 'reduceOnly') !== true || field(intent, 'symbol') !== refuse.symbol)
    return null;
  return {
    definite: true,
    accepted: false,
    refusal: { venueId: sim.venue.id, code: 'venue_rejected', detail: `${refuse.reason} (TEST switch)` },
    asOf: sim.venueTime(),
  };
}

/** Light info reads that weigh 2 on Hyperliquid's rate-limit table (packages/venue-hyperliquid/src/core.ts `LIGHT_READS`). */
const LIGHT_WEIGHT_PATHS: ReadonlySet<string> = new Set([
  '/book',
  '/best-prices',
  '/perpetual-prices',
  '/balances',
  '/positions',
  '/open-orders',
  '/order-by-client-id',
  '/account-summary',
  '/account-mode',
  '/leverage',
  '/isolated-margin',
  '/position-mode',
  '/market-margin',
  '/liquidation-status',
]);

/** Request weight charged by strict real-venue mode for one HTTP path: 2 light, 20 heavy, 1 action, 0 TEST/health. */
export function requestWeightOf(path: string): number {
  if (path === '/health' || path === '/venue' || path === '/book-stream' || path.startsWith('/test/')) return 0;
  if (path === '/prepare' || path === '/submit') return 1;
  return LIGHT_WEIGHT_PATHS.has(path) ? 2 : 20;
}

/**
 * The header a journey's own request carries (`journey`), so its weight is charged to the test runner's budget and
 * never to the app's: on Hyperliquid the test runner is another caller with its own limit.
 */
export const WEIGHT_CALLER_HEADER = 'x-test-venue-caller';

/** The weight caller a request's `WEIGHT_CALLER_HEADER` names: `journey`, or the app for anything else. */
export function weightCallerOf(header: string | readonly string[] | undefined): WeightCaller {
  return header === 'journey' ? 'journey' : 'app';
}

/** Each read's name by its path (`USER_VENUE_READS`), as a venue's HTTP server routes it. */
const READ_NAME_BY_PATH: ReadonlyMap<string, string> = new Map(Object.entries(USER_VENUE_READS).map(([name, spec]) => [spec.path, name]));

/**
 * Strict real-venue mode: what the real venue's adapter refuses `not_offered` is refused here as its server refuses it
 * (packages/venue-hyperliquid http-server.ts, 422 `{ refusal }`): an action kind it does not build, at `/prepare`, in its
 * words; a read it has no method for, as "<venue> does not offer <read>". Refused at this door, where the app reaches
 * the venue: the venue's own TEST setup (`seedTestVenue`, the TEST makers) runs in-process, and a journey's own call
 * is the test runner checking the venue, not the app a tester uses, so neither is refused.
 */
function notOfferedAt(
  sim: TestVenueSimulator,
  { path, body, caller }: { readonly path: string; readonly body: Record<string, unknown>; readonly caller: WeightCaller },
): VenueRefusalError | null {
  if (!sim.notOffered || caller === 'journey') return null;
  const refused = (detail: string) => new VenueRefusalError({ venueId: sim.venue.id, code: 'not_offered', detail });
  if (path === '/prepare') {
    const kind = field(body.intent, 'kind');
    const why = Object.entries(sim.notOffered.intents).find(([refusedKind]) => refusedKind === kind)?.[1];
    return why === undefined ? null : refused(why);
  }
  const name = READ_NAME_BY_PATH.get(path);
  if (!name || sim.switches.standInReads.includes(name)) return null;
  return sim.notOffered.reads.some((read) => read === name) ? refused(`${sim.venue.displayName} does not offer ${name}`) : null;
}

/** One request's answer. Exported so a test can drive it without a socket. */
export async function answerTestVenue(
  sim: TestVenueSimulator,
  method: string,
  path: string,
  rawBody: string,
  deposit: UserVenueDepositRoute | null = null,
  caller: WeightCaller = 'app',
): Promise<Answer> {
  if (!path.startsWith('/test/')) recordRequest(sim, path, null);
  if (method === 'GET' && path === '/health')
    return [200, { ok: true, label: 'TEST', venue: sim.venue.id, chainId: sim.chainId, strict: sim.realVenue }];
  if (method === 'GET' && path === '/venue')
    return [
      200,
      { label: 'TEST', venue: deposit ? { ...sim.venue, withdrawalChainId: deposit.chainId } : sim.venue, chainId: sim.chainId, deposit },
    ];
  if (method !== 'POST') return [405, { error: 'POST only' }];
  if (!path.startsWith('/test/')) {
    const budget = sim.spendWeight(requestWeightOf(path), caller);
    if (!budget.allowed) {
      return [
        429,
        {
          error: `rate limit exceeded (HTTP 429): ${budget.spent}/${budget.limit} weight spent this minute`,
          retryAfterSec: budget.retryAfterSec,
          weight: budget.spent,
          limit: budget.limit,
        },
      ];
    }
  }
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = rawBody.trim() === '' ? {} : JSON.parse(rawBody);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return [400, { error: 'the body must be a JSON object' }];
    body = decodeVenueWire<Record<string, unknown>>(parsed);
  } catch (err) {
    return [400, { error: (err as Error).message }];
  }
  try {
    const notOffered = notOfferedAt(sim, { path, body, caller });
    if (notOffered) throw notOffered;
    // A builder address's own mode read names it as `builder`, so its owner's `down` switch takes that read away too.
    const owner = path.startsWith('/test/')
      ? null
      : path === '/builder-account-mode' && typeof body.builder === 'string'
        ? body.builder.toLowerCase()
        : ownerOf(body);
    if (owner) recordRequest(sim, path, owner);
    const mine = owner ? switchesOf(sim, owner) : null;
    if (mine?.down) {
      throw new VenueRefusalError({
        venueId: sim.venue.id,
        code: 'venue_down',
        detail: `${sim.venue.displayName} is down for this account (TEST switch)`,
      });
    }
    if (path === '/submit' && mine && mine.submitDelayMs > 0) await new Promise((r) => setTimeout(r, mine.submitDelayMs));
    if ((path === '/positions' || path === '/open-orders') && owner && mine?.holdAccountReads) {
      await holdAccountRead(sim, owner, path);
    }
    const refusedClose = path === '/submit' && mine?.refuseClose ? closeRefusal(sim, body, mine.refuseClose) : null;
    if (refusedClose) return [200, encodeVenueWire(refusedClose)];
    if (path === '/submit' && mine && mine.loseAnswers > 0) {
      // Applied, then the answer is lost, as a timeout after the bytes reached the venue.
      await route({ sim, deposit }, path, body);
      mine.loseAnswers -= 1;
      return [200, encodeVenueWire({ definite: false, reason: 'timeout' })];
    }
    if (path === '/submit' && mine && mine.dropAnswers > 0) {
      mine.dropAnswers -= 1;
      return [200, encodeVenueWire({ definite: false, reason: 'timeout' })];
    }
    if (path === '/submit' && mine && mine.failBeforeApply > 0) {
      mine.failBeforeApply -= 1;
      return [500, { error: 'TEST venue error; the submit was not applied (TEST switch)' }];
    }
    if (path === '/submit' && mine && mine.failAfterSend > 0) {
      // Applied, then the venue answers a 5xx: an error after the bytes reached the venue.
      await route({ sim, deposit }, path, body);
      mine.failAfterSend -= 1;
      return [500, { error: 'TEST venue error after the submit was applied (TEST switch)' }];
    }
    const prepared = body.prepared;
    const intent = prepared && typeof prepared === 'object' && 'intent' in prepared ? prepared.intent : null;
    // A move in place, or, where the venue moves none in place, the new stop or target placed for it (svc-trade's
    // protections.ts `move` keys it `trigger-move:`).
    const moving =
      !!intent &&
      typeof intent === 'object' &&
      'kind' in intent &&
      (intent.kind === 'move_trigger' ||
        (intent.kind === 'place_order' &&
          'clientOrderKey' in intent &&
          typeof intent.clientOrderKey === 'string' &&
          intent.clientOrderKey.startsWith('trigger-move:')));
    if (path === '/submit' && mine?.refuseTriggerMoves && moving) {
      // The venue's definite no to a move: nothing applied, the order resting as it was.
      const refusal = { venueId: sim.venue.id, code: 'venue_rejected', detail: mine.refuseTriggerMoves };
      return [200, encodeVenueWire({ definite: true, accepted: false, refusal, asOf: new Date() })];
    }
    const value = await route({ sim, deposit }, path, body);
    return value === undefined ? [404, { error: `no route ${path}` }] : [200, encodeVenueWire(value)];
  } catch (err) {
    if (err instanceof VenueRefusalError) return [422, { refusal: err.refusal }];
    if (err instanceof VenueWireError) return [400, { error: err.message }];
    return [500, { error: (err as Error).message }];
  }
}

async function route(
  at: { sim: TestVenueSimulator; deposit: UserVenueDepositRoute | null },
  path: string,
  body: Record<string, unknown>,
): Promise<unknown> {
  const { sim, deposit } = at;
  switch (path) {
    case '/markets':
      return sim.markets(body.account ? account(body) : null);
    case '/book': {
      const depth = body.depth;
      if (typeof depth !== 'number' || !Number.isInteger(depth) || depth < 1 || depth > 50)
        throw new VenueWireError('depth is a whole number from 1 to 50');
      return sim.book(str(body, 'symbol'), depth);
    }
    case '/preview':
      return sim.preview(account(body), body.intent as PlaceUserOrderIntent);
    case '/best-prices':
      return sim.bestPrices(str(body, 'symbol'));
    case '/perpetual-prices':
      return sim.perpetualPrices();
    case '/spot-days':
      return sim.spotDays();
    case '/trades':
      return sim.trades(str(body, 'symbol'), readLimit(body));
    case '/candles': {
      const interval = body.interval;
      if (typeof interval !== 'string' || !Object.hasOwn(VENUE_CANDLE_INTERVALS, interval))
        throw new VenueWireError(`interval is one of ${Object.keys(VENUE_CANDLE_INTERVALS).join(', ')}`);
      return sim.candles(str(body, 'symbol'), interval as VenueCandleInterval, readCandleQuery(body));
    }
    case '/funding-payments':
      return sim.fundingPayments(account(body), sinceOf(body));
    case '/price-history': {
      const kind = body.kind;
      if (kind !== 'mark' && kind !== 'index') throw new VenueWireError('kind is mark or index');
      return sim.priceHistory(str(body, 'symbol'), kind, sinceOf(body));
    }
    case '/funding-history': {
      const since = body.since;
      if (!(since instanceof Date)) throw new VenueWireError('since is required (an ISO time)');
      return sim.fundingHistory(str(body, 'symbol'), since);
    }
    case '/prepare':
      return sim.prepare(account(body), body.signer as VenueSigner, body.intent as VenueIntent);
    case '/submit':
      return sim.submit(body.prepared as PreparedVenueAction, body.signature as VenueSignature);
    case '/balances':
      return figuresAsSwitched(sim, account(body).owner, await sim.balances(account(body)));
    case '/open-orders':
      return sim.openOrders(account(body));
    case '/positions':
      return figuresAsSwitched(sim, account(body).owner, await sim.positions(account(body)));
    case '/agents':
      return sim.agents(account(body));
    case '/order-history':
      return sim.orderHistory(account(body));
    case '/order-by-client-id':
      return sim.orderByClientId(account(body), str(body, 'venueClientOrderId'));
    case '/order-signer':
      return sim.orderSigner(account(body), str(body, 'venueClientOrderId'));
    case '/fills': {
      const since = body.since;
      if (!(since instanceof Date)) throw new VenueWireError('since is required (an ISO time)');
      return sim.fills(account(body), since);
    }
    case '/withdrawal':
      return sim.withdrawal(account(body), str(body, 'nonce'));
    case '/withdrawal-terms':
      return sim.withdrawalTerms(str(body, 'asset'));
    case '/deposit-routes': {
      // The bridge's own asset takes the route the server publishes (`deposit`); the rest are the simulator's.
      const routes = await sim.depositRoutes();
      if (!deposit) return routes;
      const how = `The venue's deposit address on ${deposit.network ?? `chain ${deposit.chainId}`}`;
      const rows = routes.value.filter((r) => r.asset !== deposit.asset);
      rows.push({ asset: deposit.asset, network: deposit.network ?? `chain ${deposit.chainId}`, how });
      return { ...routes, value: rows.sort((a, b) => (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0)) };
    }
    case '/deposits':
      return sim.deposits(account(body));
    case '/arrivals':
      return sim.arrivals(account(body));
    case '/builder-fee-approval':
      return sim.builderFeeApproval(account(body), str(body, 'builder'));
    case '/fee-status':
      return sim.feeStatus(body.account ? account(body) : null);
    case '/builder-totals':
      return sim.builderTotals(str(body, 'builder'));
    case '/builder-claims':
      return sim.builderClaims(str(body, 'builder'));
    case '/builder-account-mode':
      return sim.builderAccountMode(str(body, 'builder'));
    case '/leverage':
      return sim.leverage(account(body), str(body, 'symbol'));
    case '/leverage-change': {
      const bps = body.leverageBps;
      if (typeof bps !== 'number' || !Number.isInteger(bps) || bps < 1) throw new VenueWireError('leverageBps is a whole number');
      const mode = body.marginMode;
      if (mode !== 'cross' && mode !== 'isolated') throw new VenueWireError('marginMode is cross or isolated');
      return sim.leverageChange(account(body), str(body, 'symbol'), bps, mode);
    }
    case '/isolated-margin':
      return sim.isolatedMargin(account(body), str(body, 'symbol'));
    case '/margin-change':
      return sim.marginChange(account(body), str(body, 'nonce'));
    case '/account-summary':
      return sim.accountSummary(account(body));
    case '/account-history': {
      const range = body.range;
      if (range !== 'day' && range !== 'week' && range !== 'month' && range !== 'all')
        throw new VenueWireError('range is day, week, month or all');
      return sim.accountHistory(account(body), range);
    }
    case '/account-mode':
      return sim.accountMode(account(body));
    case '/position-mode':
      return sim.positionMode(account(body), str(body, 'symbol'));
    case '/vaults':
      return sim.vaults();
    case '/vault-holdings':
      return sim.vaultHoldings(account(body));
    case '/staking':
      return sim.staking();
    case '/staking-account':
      return sim.stakingAccount(account(body));
    case '/sub-accounts':
      return sim.subAccounts(account(body));
    case '/transfer':
      return sim.transfer(account(body), str(body, 'nonce'));
    case '/market-margin':
      return sim.marketMargin(account(body), str(body, 'symbol'));
    case '/settlements': {
      const since = body.since;
      if (!(since instanceof Date)) throw new VenueWireError('since is required (an ISO time)');
      return sim.settlements(account(body), since);
    }
    case '/scheduled-cancel':
      return sim.scheduledCancel(account(body));
    // J-derivatives-07: a liquidation and its aftermath, as the venue reports them.
    case '/liquidation-status':
      return sim.liquidationStatus(account(body), str(body, 'symbol'));
    case '/liquidations':
      return sim.liquidations(account(body), sinceOf(body));
    case '/insurance-fund':
      return sim.insuranceFund();
    case '/adl-rules':
      return sim.adlRules();
    case '/deleverages':
      return sim.deleverages(account(body), sinceOf(body));
    case '/liquidation-alerts':
      return sim.liquidationAlerts(body.symbol === null || body.symbol === undefined ? null : str(body, 'symbol'), readLimit(body));
    // ── TEST controls ──
    case '/test/deposit': {
      const amount = body.amount;
      if (typeof amount !== 'bigint') throw new VenueWireError('amount is required (a decimal string)');
      return { credited: sim.deposit(account(body), str(body, 'asset'), amount as Amount, str(body, 'depositRef')), label: 'TEST' };
    }
    case '/test/stake': {
      const amount = body.amount;
      if (typeof amount !== 'bigint') throw new VenueWireError('amount is required (a decimal string)');
      return { staked: sim.testStake(account(body), str(body, 'asset'), amount as Amount, str(body, 'stakeRef')), label: 'TEST' };
    }
    case '/test/deficit': {
      const amount = body.amount;
      if (typeof amount !== 'bigint') throw new VenueWireError('amount is required (a decimal string)');
      return { booked: sim.bookDeficit(account(body), str(body, 'asset'), amount as Amount, str(body, 'lossRef')), label: 'TEST' };
    }
    case '/test/deposit-route': {
      // TEST: the venue's route for one asset its bridge does not take, in its own words; null withdraws it (J-wallet-24 #5).
      const given: unknown = body.route;
      if (given === null) sim.setAssetRoute(str(body, 'asset'), null);
      else if (typeof given === 'object' && !Array.isArray(given))
        sim.setAssetRoute(str(body, 'asset'), { network: str({ ...given }, 'network'), how: str({ ...given }, 'how') });
      else throw new VenueWireError('route is required: { network, how } or null');
      return { ok: true, label: 'TEST' };
    }
    case '/test/switches': {
      if (typeof body.venueDown === 'boolean') sim.switches.venueDown = body.venueDown;
      if (typeof body.unlistPerpetuals === 'boolean') sim.switches.unlistPerpetuals = body.unlistPerpetuals;
      if (typeof body.builderTotalsUnknown === 'boolean') sim.switches.builderTotalsUnknown = body.builderTotalsUnknown;
      if (body.declaredAgentPermissionReach !== undefined) {
        const reach = body.declaredAgentPermissionReach;
        if (reach !== 'own_account_only' && reach !== 'owner_accounts')
          throw new VenueWireError("declaredAgentPermissionReach must be 'own_account_only' or 'owner_accounts'");
        sim.declareAgentPermissionReach(reach);
      }
      if (body.amendsInPlace !== undefined) {
        if (typeof body.amendsInPlace !== 'boolean') throw new VenueWireError('amendsInPlace must be true or false');
        sim.declareAmendsInPlace(body.amendsInPlace);
      }
      if (body.movesTriggersInPlace !== undefined) {
        if (typeof body.movesTriggersInPlace !== 'boolean') throw new VenueWireError('movesTriggersInPlace must be true or false');
        sim.declareMovesTriggersInPlace(body.movesTriggersInPlace);
      }
      if (body.cancelsPerAction !== undefined) {
        const n = body.cancelsPerAction;
        if (n !== null && !(typeof n === 'number' && Number.isInteger(n) && n > 1))
          throw new VenueWireError('cancelsPerAction must be a whole number above 1, or null');
        sim.declareCancelsPerAction(n);
      }
      if (body.tradesSignedBy !== undefined) {
        const by = body.tradesSignedBy;
        if (by !== null && by !== 'session_key') throw new VenueWireError("tradesSignedBy must be 'session_key' or null");
        sim.declareTradesSignedBy(by);
      }
      if (body.scheduledCancelMinLeadMs !== undefined) {
        const n = body.scheduledCancelMinLeadMs;
        if (n !== null && !(typeof n === 'number' && Number.isInteger(n) && n >= 0))
          throw new VenueWireError('scheduledCancelMinLeadMs must be a whole number of ms, or null');
        sim.declareScheduledCancel(n);
      }
      if (body.otherFeesUnpublished !== undefined) {
        if (typeof body.otherFeesUnpublished !== 'boolean') throw new VenueWireError('otherFeesUnpublished must be true or false');
        sim.switches.otherFeesUnpublished = body.otherFeesUnpublished;
      }
      if (body.withdrawalFee !== undefined) sim.switches.withdrawalFee = maybeKnownAmount(body.withdrawalFee, 'withdrawalFee');
      if (body.networkFee !== undefined) sim.switches.networkFee = maybeKnownAmount(body.networkFee, 'networkFee');
      if (body.withdrawalArrivalSeconds !== undefined) {
        const n = body.withdrawalArrivalSeconds;
        if (n !== null && !(typeof n === 'number' && Number.isInteger(n) && n > 0))
          throw new VenueWireError('withdrawalArrivalSeconds must be a whole number of seconds, or null');
        sim.switches.withdrawalArrivalSeconds = n;
      }
      if (body.withdrawalsHeld !== undefined) {
        if (typeof body.withdrawalsHeld !== 'boolean') throw new VenueWireError('withdrawalsHeld must be true or false');
        sim.switches.withdrawalsHeld = body.withdrawalsHeld;
      }
      if (body.builderModeRequirementUnpublished !== undefined) {
        if (typeof body.builderModeRequirementUnpublished !== 'boolean')
          throw new VenueWireError('builderModeRequirementUnpublished must be true or false');
        sim.switches.builderModeRequirementUnpublished = body.builderModeRequirementUnpublished;
      }
      if (body.crossTiersUnpublished !== undefined) {
        if (typeof body.crossTiersUnpublished !== 'boolean') throw new VenueWireError('crossTiersUnpublished must be true or false');
        sim.switches.crossTiersUnpublished = body.crossTiersUnpublished;
      }
      if (body.arrivalsNotOffered !== undefined) {
        if (typeof body.arrivalsNotOffered !== 'boolean') throw new VenueWireError('arrivalsNotOffered must be true or false');
        sim.switches.arrivalsNotOffered = body.arrivalsNotOffered;
      }
      if (body.standInReads !== undefined) {
        const reads = body.standInReads;
        if (!Array.isArray(reads) || !reads.every((r): r is string => typeof r === 'string' && Object.hasOwn(USER_VENUE_READS, r)))
          throw new VenueWireError('standInReads must list venue reads by name (USER_VENUE_READS)');
        sim.switches.standInReads = [...new Set(reads)];
      }
      if (body.ratesByTier !== undefined) {
        if (typeof body.ratesByTier !== 'boolean') throw new VenueWireError('ratesByTier must be true or false');
        sim.switches.ratesByTier = body.ratesByTier;
      }
      if (body.cancelVisibleNextPoll !== undefined) {
        if (typeof body.cancelVisibleNextPoll !== 'boolean') throw new VenueWireError('cancelVisibleNextPoll must be true or false');
        sim.switches.cancelVisibleNextPoll = body.cancelVisibleNextPoll;
      }
      if (body.weightBudgetPerMinute !== undefined) {
        const w = body.weightBudgetPerMinute;
        if (w !== null && !(typeof w === 'number' && Number.isInteger(w) && w > 0))
          throw new VenueWireError('weightBudgetPerMinute must be a positive whole number, or null');
        sim.switches.weightBudgetPerMinute = w;
      }
      if (body.depositExplorerTxUrl === null || typeof body.depositExplorerTxUrl === 'string') {
        const url = body.depositExplorerTxUrl;
        if (url !== null && !/^(https:\/\/|\/(?!\/))/.test(url))
          throw new VenueWireError('depositExplorerTxUrl must be https:// or a path');
        sim.switches.depositExplorerTxUrl = url;
      }
      return {
        venueDown: sim.switches.venueDown,
        unlistPerpetuals: sim.switches.unlistPerpetuals,
        builderTotalsUnknown: sim.switches.builderTotalsUnknown,
        declaredAgentPermissionReach: sim.venue.agentPermissionReach,
        amendsInPlace: sim.venue.amendsInPlace === true,
        movesTriggersInPlace: sim.venue.movesTriggersInPlace === true,
        cancelsPerAction: sim.venue.cancelsPerAction ?? null,
        scheduledCancelMinLeadMs: sim.venue.scheduledCancel?.minLeadMs ?? null,
        tradesSignedBy: sim.venue.tradesSignedBy ?? null,
        withdrawalFee: sim.switches.withdrawalFee,
        networkFee: sim.switches.networkFee,
        withdrawalArrivalSeconds: sim.switches.withdrawalArrivalSeconds,
        withdrawalsHeld: sim.switches.withdrawalsHeld,
        depositExplorerTxUrl: sim.switches.depositExplorerTxUrl,
        otherFeesUnpublished: sim.switches.otherFeesUnpublished,
        builderModeRequirementUnpublished: sim.switches.builderModeRequirementUnpublished,
        crossTiersUnpublished: sim.switches.crossTiersUnpublished,
        arrivalsNotOffered: sim.switches.arrivalsNotOffered,
        standInReads: sim.switches.standInReads,
        ratesByTier: sim.switches.ratesByTier,
        cancelVisibleNextPoll: sim.switches.cancelVisibleNextPoll,
        weightBudgetPerMinute: sim.switches.weightBudgetPerMinute,
        label: 'TEST',
      };
    }
    case '/test/account-mode': {
      // J-derivatives-29: the account's mode, its day's action count, a mode withheld from reads, a switch refused.
      const set: Parameters<TestVenueSimulator['testAccountMode']>[1] = {};
      if (body.mode !== undefined) {
        if (body.mode !== 'standard' && body.mode !== 'unified' && body.mode !== 'portfolio_margin')
          throw new VenueWireError("mode is 'standard', 'unified' or 'portfolio_margin'");
        set.mode = body.mode;
      }
      if (body.actionsToday !== undefined) {
        const n = body.actionsToday;
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 1_000_000)
          throw new VenueWireError('actionsToday is a whole number 0 to 1000000');
        set.actionsToday = n;
      }
      if (body.unreported !== undefined) {
        if (typeof body.unreported !== 'boolean') throw new VenueWireError('unreported is true or false');
        set.unreported = body.unreported;
      }
      if (body.refuseSwitch !== undefined) {
        if (body.refuseSwitch !== null && (typeof body.refuseSwitch !== 'string' || body.refuseSwitch.trim() === ''))
          throw new VenueWireError("refuseSwitch is the venue's reason, or null");
        set.refuseSwitch = body.refuseSwitch;
      }
      sim.testAccountMode(account(body), set);
      return { label: 'TEST', ...(await sim.accountMode(account(body))) };
    }
    case '/test/vault-lockup': {
      // J-derivatives-31 #5: the venue's clock passes the lock-up of one account's position in one vault.
      const vault = str(body, 'vault');
      const endedAt = sim.testVaultLockUpPassed(account(body), vault);
      return { label: 'TEST', lockUpEndsAt: endedAt.toISOString(), ...(await sim.vaultHoldings(account(body))) };
    }
    case '/test/staking-published': {
      // J-cex-spot-21 #1: the venue withholds its reward rate or its discount tiers (false) or publishes them again (true).
      const set: { rewardRate?: boolean; tiers?: boolean } = {};
      for (const k of ['rewardRate', 'tiers'] as const) {
        const v: unknown = body[k];
        if (v === undefined) continue;
        if (typeof v !== 'boolean') throw new VenueWireError(`${k} must be true or false`);
        set[k] = v;
      }
      if (Object.keys(set).length === 0) throw new VenueWireError('rewardRate or tiers must be true or false');
      sim.testStakingPublished(set);
      return { label: 'TEST', ...(await sim.staking()) };
    }
    case '/test/staking': {
      // J-cex-spot-21 #6 #7 #8 #9: one account's staking, as the venue's clock or the venue itself moves it.
      const given: unknown = body.reward;
      const reward: Record<string, unknown> | null =
        given !== null && typeof given === 'object' ? Object.fromEntries(Object.entries(given)) : null;
      sim.testStaking(account(body), {
        ...(typeof body.passLockUp === 'string' ? { passLockUp: body.passLockUp } : {}),
        ...(body.passQueue === true ? { passQueue: true } : {}),
        ...(reward
          ? {
              reward: {
                validator: str(reward, 'validator'),
                amount: amountIn(reward),
                rewardRef: str(reward, 'rewardRef'),
              },
            }
          : {}),
        ...(typeof body.fillPending === 'string' ? { fillPending: parseAmount(body.fillPending) } : {}),
      });
      return { label: 'TEST', ...(await sim.stakingAccount(account(body))) };
    }
    case '/test/account-switches':
      return { ...setAccountSwitches(sim, body), label: 'TEST' };
    case '/test/requests': {
      const counts = requestCountsOf(sim);
      if (body.owner !== undefined) {
        const owner = str(body, 'owner').toLowerCase();
        if (!/^0x[0-9a-f]{40}$/.test(owner)) throw new VenueWireError('owner must be a 0x address');
        return { owner, ...summarizeRequests(counts.byOwner.get(owner) ?? new Map()), label: 'TEST' };
      }
      return { ...summarizeRequests(counts.byPath), label: 'TEST' };
    }
    case '/test/builder-claim':
      return { claims: sim.claimBuilderFees(str(body, 'builder')), label: 'TEST' };
    case '/test/settle-withdrawals':
      // With an `account` and a `nonce`, only that withdrawal settles (`done`), so one journey never settles another's.
      if (body.nonce !== undefined)
        return { settled: sim.settleWithdrawal(account(body), str(body, 'nonce'), 'done') ? 1 : 0, label: 'TEST' };
      return { settled: sim.settleWithdrawals(), label: 'TEST' };
    case '/test/set-mark': {
      const price = body.price;
      if (typeof price !== 'bigint') throw new VenueWireError('price is required (a decimal string)');
      sim.setMark(str(body, 'symbol'), price as Amount);
      return { ok: true, label: 'TEST' };
    }
    case '/test/day-open': {
      const price = body.price;
      if (price !== undefined && typeof price !== 'bigint')
        throw new VenueWireError('price is a decimal string, or absent to publish none');
      sim.setDayOpen(str(body, 'symbol'), price ?? null);
      return { ok: true, label: 'TEST' };
    }
    case '/test/set-index': {
      const price = body.price;
      if (typeof price !== 'bigint') throw new VenueWireError('price is required (a decimal string)');
      sim.setIndex(str(body, 'symbol'), price as Amount);
      return { ok: true, label: 'TEST' };
    }
    // J-derivatives-08: the TEST venue closes a perpetual's funding period now, publishes or withholds its funding, and
    // publishes or withholds its index.
    case '/test/settle-funding':
      return { ...sim.settleFunding(str(body, 'symbol')), label: 'TEST' };
    case '/test/funding-published': {
      if (typeof body.published !== 'boolean') throw new VenueWireError('published is true or false');
      sim.setFundingPublished(str(body, 'symbol'), body.published);
      return { ok: true, label: 'TEST' };
    }
    case '/test/index-published': {
      if (typeof body.published !== 'boolean') throw new VenueWireError('published is true or false');
      sim.setIndexPublished(str(body, 'symbol'), body.published);
      return { ok: true, label: 'TEST' };
    }
    case '/test/ladder-mid': {
      const price = body.price;
      if (typeof price !== 'bigint') throw new VenueWireError('price is required (a decimal string)');
      return { ok: true, rested: await moveTestLadder(sim, str(body, 'symbol'), price as Amount), label: 'TEST' };
    }
    case '/test/pull-ladder': {
      const side = body.side;
      if (side !== 'bid' && side !== 'ask') throw new VenueWireError("side is required ('bid' or 'ask')");
      return { ok: true, pulled: await pullTestLadder(sim, str(body, 'symbol'), side), label: 'TEST' };
    }
    case '/test/feed': {
      const state = body.state;
      if (state !== 'live' && state !== 'stale') throw new VenueWireError("state is required ('live' or 'stale')");
      const symbol = str(body, 'symbol');
      sim.setFeed(symbol, state);
      const market = (await sim.markets(null)).value.find((m) => m.symbol === symbol);
      return { feed: market?.feed ?? { known: false }, label: 'TEST' };
    }
    case '/test/session': {
      const state = body.state;
      if (state !== 'open' && state !== 'off_hours' && state !== 'closed')
        throw new VenueWireError("state is required ('open', 'off_hours' or 'closed')");
      const symbol = str(body, 'symbol');
      if (body.published !== undefined && typeof body.published !== 'boolean')
        throw new VenueWireError('published is true or false when given');
      sim.setSession(symbol, state);
      if (typeof body.published === 'boolean') sim.setSessionPublished(symbol, body.published);
      const market = (await sim.markets(null)).value.find((m) => m.symbol === symbol);
      return { session: market?.session ?? { known: false }, label: 'TEST' };
    }
    case '/test/history-kept': {
      const at = (k: 'fillsFrom' | 'candlesFrom') => {
        const v = body[k];
        if (v === undefined) return undefined;
        if (v === null || v instanceof Date) return v;
        const at = typeof v === 'string' ? new Date(v) : null;
        if (!at || Number.isNaN(at.getTime())) throw new VenueWireError(`${k} is an ISO time or null`);
        return at;
      };
      return { ...sim.keepHistoryFrom(str(body, 'symbol'), { fills: at('fillsFrom'), candles: at('candlesFrom') }), label: 'TEST' };
    }
    case '/test/fills': {
      const since = body.since;
      if (!(since instanceof Date)) throw new VenueWireError('since is required (an ISO time)');
      return { ...sim.testAllFills(since), label: 'TEST' };
    }
    case '/test/lose-answers': {
      const count = body.count;
      if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
        throw new VenueWireError('count is required (a whole number)');
      sim.loseAnswersOn(account(body), count);
      return { ok: true, label: 'TEST' };
    }
    case '/test/expire-agent':
      return { expired: sim.expireAgent(account(body), str(body, 'agentAddress')), label: 'TEST' };
    case '/test/seed':
      return { ...(await seedTestVenue(sim)), label: 'TEST' };
    case '/test/market-status': {
      const status = body.status;
      if (status !== null && (typeof status !== 'string' || !MARKET_STATUSES.has(status)))
        throw new VenueWireError('status is trading, limit_only, halted, cancel_only, delisted or null');
      sim.setMarketStatus(str(body, 'symbol'), status as UserVenueMarketStatus | null);
      return { ok: true, label: 'TEST' };
    }
    case '/test/market-leverage': {
      const cap = body.maxLeverageBps;
      if (typeof cap !== 'number') throw new VenueWireError('maxLeverageBps is a number of bps');
      const symbol = str(body, 'symbol');
      sim.setMarketMaxLeverage(symbol, cap);
      return { maxLeverageBps: cap, label: 'TEST' };
    }
    case '/test/insurance-fund': {
      if (typeof body.published !== 'boolean') throw new VenueWireError('published is true or false');
      sim.setInsuranceFundPublished(body.published);
      return { fund: (await sim.insuranceFund()).value, label: 'TEST' };
    }
    case '/test/adl-rules': {
      if (body.published === false) sim.setAdlRules(null);
      else sim.setAdlRules({ version: str(body, 'version'), text: str(body, 'text') });
      return { rules: (await sim.adlRules()).value, label: 'TEST' };
    }
    case '/test/deleverage': {
      const price = body.price;
      if (typeof price !== 'bigint') throw new VenueWireError('price is required (a decimal string)');
      return { deleverage: sim.deleverage(account(body), str(body, 'symbol'), price as Amount), label: 'TEST' };
    }
    case '/test/deployer-halt':
      return { event: sim.settleMarket(str(body, 'symbol'), 'deployer_halt'), label: 'TEST' };
    case '/test/split': {
      let ratio: Amount;
      try {
        ratio = parseAmount(str(body, 'ratio'));
      } catch {
        throw new VenueWireError('ratio is a decimal string above zero');
      }
      return { event: sim.settleMarket(str(body, 'symbol'), 'split', ratio), label: 'TEST' };
    }
    case '/test/open-interest-cap': {
      const cap = body.capSize;
      if (cap !== null && typeof cap !== 'bigint') throw new VenueWireError('capSize is a decimal string of base units, or null');
      const symbol = str(body, 'symbol');
      sim.setOpenInterestCap(symbol, cap as Amount | null);
      const market = (await sim.markets(null)).value.find((m) => m.symbol === symbol);
      return { openInterest: market?.openInterest ?? { known: false }, label: 'TEST' };
    }
    case '/test/market-triggers': {
      const sources = body.sources;
      if (!Array.isArray(sources) || sources.some((x) => x !== 'mark' && x !== 'last'))
        throw new VenueWireError('sources is a list of "mark" and "last" ([] for none)');
      sim.setTriggerSources(str(body, 'symbol'), sources as ('mark' | 'last')[]);
      return { ok: true, label: 'TEST' };
    }
    case '/test/attached-exits':
      if (typeof body.on !== 'boolean') throw new VenueWireError('on is true or false');
      sim.setAttachedExits(str(body, 'symbol'), body.on);
      return { ok: true, label: 'TEST' };
    case '/test/fee-tier-update':
      return { ...sim.updateFeeTier(str(body, 'owner')), label: 'TEST' };
    case '/test/market-fees': {
      const fee = (k: string): MaybeKnown<Amount> => {
        const v = body[k];
        if (v === null) return { known: false };
        // A maker rebate is a maker rate below zero; a taker rate never is.
        if (typeof v !== 'bigint' || (v < 0n && k !== 'makerFeeBps'))
          throw new VenueWireError(`${k} is a decimal string of bps, or null for "not published"`);
        return { known: true, value: v as Amount };
      };
      sim.setMarketFees(str(body, 'symbol'), { makerFeeBps: fee('makerFeeBps'), takerFeeBps: fee('takerFeeBps') });
      return { ok: true, label: 'TEST' };
    }
    case '/test/market-limits': {
      const limit = (k: string): Amount | null => {
        const v = body[k];
        if (v === null) return null;
        if (typeof v !== 'bigint') throw new VenueWireError(`${k} is a decimal string or null`);
        return v as Amount;
      };
      // The published rules (J-cex-spot-04): a key left out keeps the rule as it is, null takes it away.
      const rule = (k: string): Amount | null | undefined => (k in body ? limit(k) : undefined);
      sim.setMarketLimits(str(body, 'symbol'), {
        maxOrderQty: rule('maxOrderQty'),
        maxOrderNotional: rule('maxOrderNotional'),
        minOrderNotional: rule('minOrderNotional'),
        priceBandBps: rule('priceBandBps'),
        maxOpenOrders: 'maxOpenOrders' in body ? openOrdersCap(body.maxOpenOrders) : undefined,
      });
      return { ok: true, label: 'TEST' };
    }
    case '/test/price-band': {
      // J-derivatives-02 #8: widen a market's dynamic price range with the venue's reason, or null to restore its usual band.
      const symbol = str(body, 'symbol');
      const width = body.widthBps;
      if (width === null) {
        sim.setDynamicPriceBand(symbol, null);
      } else if (typeof width === 'bigint') {
        const reason = typeof body.reason === 'string' && body.reason.trim() !== '' ? body.reason : 'TEST: dynamic price range widened';
        sim.setDynamicPriceBand(symbol, { widthBps: width, reason });
      } else {
        throw new VenueWireError('widthBps is a decimal string or null');
      }
      const market = (await sim.markets(null)).value.find((m) => m.symbol === symbol);
      return { priceBand: market?.priceBand ?? { known: false }, label: 'TEST' };
    }
    case '/test/market-add': {
      const symbol = str(body, 'symbol');
      const asset = (k: string): string => {
        const v = str(body, k);
        if (!/^[A-Z0-9]{2,20}$/.test(v)) throw new VenueWireError(`${k} is an asset code (A-Z, 0-9)`);
        return v;
      };
      if (!/^[A-Z0-9][A-Z0-9/._-]{0,63}$/.test(symbol)) throw new VenueWireError('symbol is a venue symbol (A-Z, 0-9, / . _ -)');
      const cap = (k: string): Amount | null => {
        const v = body[k];
        if (v === null) return null;
        if (typeof v !== 'bigint' || v <= 0n) throw new VenueWireError(`${k} is a decimal string above zero, or null`);
        return v as Amount;
      };
      const step = (k: string, fallback: Amount): Amount => {
        if (!(k in body) || body[k] === undefined) return fallback;
        const v = body[k];
        if (typeof v !== 'bigint' || v <= 0n) throw new VenueWireError(`${k} is a decimal string above zero`);
        return v;
      };
      const openingWindowEndsAt =
        body.openingWindowEndsAt === undefined || body.openingWindowEndsAt === null
          ? null
          : body.openingWindowEndsAt instanceof Date
            ? body.openingWindowEndsAt
            : (() => {
                throw new VenueWireError('openingWindowEndsAt is an ISO time or null');
              })();
      const zone: 'higher_risk' | null =
        body.zone === undefined || body.zone === null
          ? null
          : body.zone === 'higher_risk'
            ? 'higher_risk'
            : (() => {
                throw new VenueWireError("zone is 'higher_risk' or null");
              })();
      const zoneOrderCap = 'zoneOrderCap' in body ? cap('zoneOrderCap') : null;
      const SPOT_TIF = ['GTC', 'IOC', 'ALO'] as const;
      const offered = (one: unknown): one is (typeof SPOT_TIF)[number] => SPOT_TIF.some((name) => name === one);
      const named: unknown = body.timeInForce;
      const timeInForce =
        named === undefined || named === null
          ? [...SPOT_TIF]
          : Array.isArray(named) && named.length > 0 && named.every(offered) && new Set(named).size === named.length
            ? SPOT_TIF.filter((name) => named.includes(name))
            : (() => {
                throw new VenueWireError('timeInForce is a list of GTC, IOC and ALO, each at most once, or null');
              })();
      const assetClass: 'crypto' | 'equity' | null =
        body.assetClass === undefined || body.assetClass === null
          ? null
          : body.assetClass === 'crypto' || body.assetClass === 'equity'
            ? body.assetClass
            : (() => {
                throw new VenueWireError("assetClass is 'crypto', 'equity' or null");
              })();
      const rawSession =
        typeof body.session === 'object' && body.session !== null && !Array.isArray(body.session)
          ? Object.fromEntries(Object.entries(body.session))
          : undefined;
      const session = rawSession
        ? {
            homeMarket:
              typeof rawSession.homeMarket === 'string' && rawSession.homeMarket.trim() ? rawSession.homeMarket.trim() : 'TEST Session',
            reopensAfterMs:
              typeof rawSession.reopensAfterMs === 'number' && Number.isFinite(rawSession.reopensAfterMs) && rawSession.reopensAfterMs > 0
                ? rawSession.reopensAfterMs
                : 3_600_000,
            closedAtStart: rawSession.closed === true,
            closedRule:
              typeof rawSession.closedRule === 'string' && rawSession.closedRule.trim()
                ? rawSession.closedRule.trim()
                : 'This market is closed. Orders are not queued while it is closed.',
          }
        : undefined;
      sim.addMarket({
        symbol,
        kind: 'spot',
        baseAsset: asset('baseAsset'),
        quoteAsset: asset('quoteAsset'),
        orderTypes: ['limit', 'market'],
        timeInForce,
        marginModes: [],
        maxLeverageBps: null,
        tickSize: step('tickSize', parseAmount('0.1')),
        lotSize: step('lotSize', parseAmount('0.001')),
        makerFeeBps: { known: true, value: parseAmount('1') },
        takerFeeBps: { known: true, value: parseAmount('3.5') },
        status: 'trading',
        maxOrderQty: cap('maxOrderQty'),
        maxOrderNotional: cap('maxOrderNotional'),
        // TEST: the same spot builder-fee cap as BTC-USDC.
        builderFeeCapBps: { known: true, value: parseAmount('100') },
        // The published rules: TEST_SPOT_RULES unless the body names its own (null: not published); strict real-venue mode leaves priceBandBps null by default.
        minOrderNotional: 'minOrderNotional' in body ? cap('minOrderNotional') : TEST_SPOT_RULES.minOrderNotional,
        priceBandBps: 'priceBandBps' in body ? cap('priceBandBps') : sim.realVenue ? null : TEST_SPOT_RULES.priceBandBps,
        maxOpenOrders: 'maxOpenOrders' in body ? openOrdersCap(body.maxOpenOrders) : TEST_SPOT_RULES.maxOpenOrders,
        ...(openingWindowEndsAt ? { openingWindowEndsAt } : {}),
        ...(zone ? { zone, zoneOrderCap } : {}),
        ...(session ? { session } : {}),
        ...(assetClass ? { assetClass } : {}),
      });
      return { ok: true, symbol, label: 'TEST' };
    }
    case '/test/seed-prints': {
      const symbol = str(body, 'symbol');
      const rawEntries = body.entries;
      if (!Array.isArray(rawEntries) || rawEntries.length === 0 || rawEntries.length > 2000)
        throw new VenueWireError('entries is a non-empty array of at most 2000 prints');
      const entries = rawEntries.map((item) => {
        if (!item || typeof item !== 'object') throw new VenueWireError('each entry is an object');
        const tradedAt = 'tradedAt' in item ? item.tradedAt : undefined;
        const price = 'price' in item ? item.price : undefined;
        const amount = 'amount' in item ? item.amount : undefined;
        if (!(tradedAt instanceof Date)) throw new VenueWireError('tradedAt is an ISO time');
        if (typeof price !== 'bigint' || typeof amount !== 'bigint') throw new VenueWireError('price and amount are decimal strings');
        const takerSide = 'takerSide' in item && item.takerSide === 'sell' ? 'sell' : 'buy';
        return { tradedAt, price, amount, takerSide } as const;
      });
      return { ok: true, count: sim.testSeedPrints(symbol, entries), label: 'TEST' };
    }
    default:
      return undefined;
  }
}

/** A TEST open-order cap from a body: a whole number above zero, or null for "not published". */
function openOrdersCap(v: unknown): number | null {
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0)
    throw new VenueWireError('maxOpenOrders is a whole number above zero, or null');
  return v;
}

/** One open `/book-stream`: its market, depth, response, and the levels and sequence it last sent. */
interface BookWatcher {
  readonly symbol: string;
  readonly depth: number;
  readonly res: http.ServerResponse;
  last: string | null;
}

interface TradesWatcher {
  readonly symbol: string;
  readonly res: http.ServerResponse;
  /** The newest trade id sent; undefined before the first event, null when the first event was empty. */
  newest: string | null | undefined;
  /** The refusal last sent, until prints come again. */
  refused: string | null;
}

/** How many prints a trades stream sends first, and looks back through for new ones. */
const TRADES_STREAM_HELD = 30;

/** How often an open book stream sends a comment line when its book has not moved, so a dead link is noticed. */
const BOOK_STREAM_KEEPALIVE_MS = 15_000;

/**
 * `GET /book-stream?symbol=&depth=`: one market's book pushed as it moves, as server-sent events, so a reader
 * never polls `/book`. The first event is the book now; each later one is the book after a change, sent as the venue
 * makes it (`onBookMove`). After each call and each scheduled-cancel sweep every watched book is checked once more, so a
 * change that moved no sequence is still sent. Each `data:` line is what `/book` answers; a book the venue refuses to read
 * (down, an unknown market) is one `event: refusal` with the refusal, and the stream stays open for the book's return.
 * A change is sent as it happens, mid-call: a move that cancels and rests a ladder is pushed level by level, as a venue's
 * own feed sends it.
 */
export class TestVenueBookStreams {
  readonly #watchers = new Set<BookWatcher>();

  constructor(private readonly sim: TestVenueSimulator) {
    sim.onBookMove((symbol) => {
      for (const w of this.#watchers) if (w.symbol === symbol) void this.#send(w);
    });
  }

  get open(): number {
    return this.#watchers.size;
  }

  attach(book: { readonly symbol: string; readonly depth: number }, req: http.IncomingMessage, res: http.ServerResponse): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.flushHeaders();
    const w: BookWatcher = { symbol: book.symbol, depth: book.depth, res, last: null };
    this.#watchers.add(w);
    const keepalive = setInterval(() => res.write(': keepalive\n\n'), BOOK_STREAM_KEEPALIVE_MS);
    keepalive.unref();
    const done = () => {
      clearInterval(keepalive);
      this.#watchers.delete(w);
    };
    req.once('close', done);
    res.once('close', done);
    void this.#send(w);
  }

  /** Push every watched book that moved since its last event. */
  async check(): Promise<void> {
    await Promise.all([...this.#watchers].map((w) => this.#send(w)));
  }

  async #send(w: BookWatcher): Promise<void> {
    let frame: string;
    let levelsAndSequence: string;
    try {
      const book = await this.sim.book(w.symbol, w.depth);
      levelsAndSequence = JSON.stringify(encodeVenueWire(book.value));
      frame = `data: ${JSON.stringify(encodeVenueWire(book))}\n\n`;
    } catch (err) {
      const refusal =
        err instanceof VenueRefusalError ? err.refusal : { venueId: this.sim.venue.id, code: 'venue_down', detail: String(err) };
      levelsAndSequence = `refusal:${JSON.stringify(refusal)}`;
      frame = `event: refusal\ndata: ${JSON.stringify(refusal)}\n\n`;
    }
    if (levelsAndSequence === w.last || w.res.writableEnded) return;
    w.last = levelsAndSequence;
    w.res.write(frame);
  }
}

/**
 * `GET /trades-stream?symbol=`: one market's public prints pushed as they happen, as server-sent events. The first
 * event is the prints held now, oldest first (`[]` for none); each later one is the prints made since, oldest first,
 * sent when the venue's book moves (a match moves it) and after each call. A market the venue refuses to read is one
 * `event: refusal`, and the stream stays open.
 */
export class TestVenueTradeStreams {
  readonly #watchers = new Set<TradesWatcher>();

  constructor(private readonly sim: TestVenueSimulator) {
    sim.onBookMove((symbol) => {
      for (const w of this.#watchers) if (w.symbol === symbol) void this.#send(w);
    });
  }

  get open(): number {
    return this.#watchers.size;
  }

  attach(symbol: string, req: http.IncomingMessage, res: http.ServerResponse): void {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.flushHeaders();
    const w: TradesWatcher = { symbol, res, newest: undefined, refused: null };
    this.#watchers.add(w);
    const keepalive = setInterval(() => res.write(': keepalive\n\n'), BOOK_STREAM_KEEPALIVE_MS);
    keepalive.unref();
    const done = () => {
      clearInterval(keepalive);
      this.#watchers.delete(w);
    };
    req.once('close', done);
    res.once('close', done);
    void this.#send(w);
  }

  /** Push every watched market's prints made since its last event. */
  async check(): Promise<void> {
    await Promise.all([...this.#watchers].map((w) => this.#send(w)));
  }

  async #send(w: TradesWatcher): Promise<void> {
    let prints: readonly VenuePrint[];
    try {
      prints = (await this.sim.trades(w.symbol, TRADES_STREAM_HELD)).value;
    } catch (err) {
      const refusal =
        err instanceof VenueRefusalError ? err.refusal : { venueId: this.sim.venue.id, code: 'venue_down', detail: String(err) };
      const text = JSON.stringify(refusal);
      if (text === w.refused || w.res.writableEnded) return;
      w.refused = text;
      w.res.write(`event: refusal\ndata: ${text}\n\n`);
      return;
    }
    if (w.res.writableEnded) return;
    const at = w.newest === undefined ? -1 : prints.findIndex((p) => p.tradeId === w.newest);
    const fresh = w.newest === undefined ? prints : at === -1 ? prints : prints.slice(0, at);
    if (w.newest !== undefined && fresh.length === 0 && w.refused === null) return;
    w.refused = null;
    w.newest = prints[0]?.tradeId ?? w.newest ?? null;
    w.res.write(`data: ${JSON.stringify(encodeVenueWire([...fresh].reverse()))}\n\n`);
  }
}

/** The HTTP handler for one simulator. Bodies are capped at 1 MiB. After each call, every open book stream sends the book if it moved. */
export function testVenueHandler(
  sim: TestVenueSimulator,
  opts: {
    readonly deposit?: UserVenueDepositRoute | null;
    readonly books?: TestVenueBookStreams;
    readonly trades?: TestVenueTradeStreams;
  } = {},
): http.RequestListener {
  const deposit = opts.deposit ?? null;
  const books = opts.books ?? new TestVenueBookStreams(sim);
  const trades = opts.trades ?? new TestVenueTradeStreams(sim);
  return (req, res) => {
    const url = new URL(req.url ?? '/', 'http://test-venue');
    if (req.method === 'GET' && url.pathname === '/book-stream') {
      const symbol = url.searchParams.get('symbol') ?? '';
      const depth = Number(url.searchParams.get('depth'));
      if (symbol === '' || !Number.isInteger(depth) || depth < 1 || depth > 50) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'symbol is required and depth is a whole number from 1 to 50' }));
        return;
      }
      books.attach({ symbol, depth }, req, res);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/trades-stream') {
      const symbol = url.searchParams.get('symbol') ?? '';
      if (symbol === '') {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'symbol is required' }));
        return;
      }
      trades.attach(symbol, req, res);
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1_048_576) {
        res.writeHead(413, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'body too large' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const path = url.pathname;
      const caller = weightCallerOf(req.headers[WEIGHT_CALLER_HEADER]);
      void answerTestVenue(sim, req.method ?? 'GET', path, Buffer.concat(chunks).toString('utf8'), deposit, caller).then(
        ([status, body]) => {
          const retryAfter =
            status === 429 && body !== null && typeof body === 'object' && 'retryAfterSec' in body && typeof body.retryAfterSec === 'number'
              ? String(body.retryAfterSec)
              : null;
          res.writeHead(status, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            ...(retryAfter ? { 'retry-after': retryAfter } : {}),
          });
          res.end(JSON.stringify(body));
          if (books.open > 0) void books.check();
          if (trades.open > 0) void trades.check();
        },
      );
    });
  };
}

export interface StartTestVenueOptions {
  readonly host: string;
  readonly port: number;
  /** The RAW `process.env.APP_ENV`. Anything but `dev` or `test` refuses to start. */
  readonly appEnv: string | undefined;
  /** The RAW `process.env.INTAFACED_BETA_POSTURE`: `test-networks` beside APP_ENV `staging` also lets a TEST venue run (the beta posture). */
  readonly betaPosture?: string;
  readonly chainId?: number;
  readonly clock?: () => Date;
  /** The venue's id and name, so a stack can run two TEST venues side by side (J-derivatives-28). Defaults: the simulator's. */
  readonly id?: string;
  readonly displayName?: string;
  /** The most orders it takes in one signed action (`place_orders`); default one per signature. */
  readonly ordersPerAction?: number;
  /** True when it lowers a resting order in place (`amend_order`); default: changed by cancel-and-replace. */
  readonly amendsInPlace?: boolean;
  /** The most orders it cancels in one signed action (`cancel_orders`); default: one cancel per signature. */
  readonly cancelsPerAction?: number;
  /** The least time ahead it takes a scheduled cancel (`schedule_cancel`), in ms; default: no scheduled cancel offered. */
  readonly scheduledCancelMinLeadMs?: number;
  /** The position modes it declares (default: one-way only), and whether it moves an open position between accounts. */
  readonly positionModes?: readonly ('one_way' | 'hedge')[];
  readonly positionMoves?: boolean;
  /** The deposit route `GET /venue` names (the TEST chain's watcher is started by the caller, chain-deposits.ts). */
  readonly deposit?: UserVenueDepositRoute | null;
  /** Strict real-venue mode, given what the real venue's adapter refuses (`SimOptions.realVenue`). */
  readonly realVenue?: UserVenueNotOffered;
  /** Override the per-minute request-weight cap (null disables); defaults to `REAL_VENUE_WEIGHT_BUDGET_PER_MINUTE` when `realVenue` is true. */
  readonly weightBudgetPerMinute?: number | null;
}

/** How often the TEST venue checks its scheduled cancels between calls. */
const SCHEDULED_CANCEL_SWEEP_MS = 250;

/** Start the TEST venue on loopback. Refuses outside APP_ENV dev/test and on a non-loopback host. */
export async function startTestVenueServer(
  opts: StartTestVenueOptions,
): Promise<{ server: http.Server; sim: TestVenueSimulator; url: string; books: TestVenueBookStreams; trades: TestVenueTradeStreams }> {
  if (opts.host !== '127.0.0.1' && opts.host !== '::1' && opts.host !== 'localhost') {
    throw new Error(`the TEST venue listens on loopback only, not ${opts.host}`);
  }
  const sim = new TestVenueSimulator({
    clock: opts.clock ?? (() => new Date()),
    markets: TEST_VENUE_MARKETS,
    feeSchedule: TEST_VENUE_FEE_TIERS,
    chainId: opts.chainId,
    // Each start names its claims apart: a restarted venue counts claims from one again, and our books key a claim by its id.
    claimIdPrefix: `sim-builder-claim-${Date.now().toString(36)}`,
    ...(opts.id ? { id: opts.id } : {}),
    ...(opts.displayName ? { displayName: opts.displayName } : {}),
    ...(opts.ordersPerAction !== undefined ? { ordersPerAction: opts.ordersPerAction } : {}),
    ...(opts.amendsInPlace ? { amendsInPlace: true } : {}),
    ...(opts.cancelsPerAction !== undefined ? { cancelsPerAction: opts.cancelsPerAction } : {}),
    ...(opts.scheduledCancelMinLeadMs !== undefined ? { scheduledCancelMinLeadMs: opts.scheduledCancelMinLeadMs } : {}),
    ...(opts.positionModes ? { positionModes: opts.positionModes } : {}),
    ...(opts.positionMoves ? { positionMoves: true } : {}),
    ...(opts.realVenue ? { realVenue: opts.realVenue } : {}),
    ...(opts.weightBudgetPerMinute !== undefined ? { weightBudgetPerMinute: opts.weightBudgetPerMinute } : {}),
  });
  refuseTestVenueOutsideTest(sim.venue, opts.appEnv, opts.betaPosture);
  const books = new TestVenueBookStreams(sim);
  const trades = new TestVenueTradeStreams(sim);
  const server = http.createServer(testVenueHandler(sim, { deposit: opts.deposit ?? null, books, trades }));
  // A scheduled cancel fires on the venue's own clock, when nobody is talking to it (J-cex-spot-07 #3).
  const sweep = setInterval(() => {
    try {
      sim.runScheduledCancels();
    } catch {
      /* a TEST sweep that throws is tried again on the next tick */
    }
    if (books.open > 0) void books.check();
    if (trades.open > 0) void trades.check();
  }, SCHEDULED_CANCEL_SWEEP_MS);
  sweep.unref();
  server.once('close', () => clearInterval(sweep));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : opts.port;
  return { server, sim, url: `http://${opts.host}:${port}`, books, trades };
}
