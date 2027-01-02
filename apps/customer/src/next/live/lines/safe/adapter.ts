/**
 * Bridges INTAFACED's live stores (`have`, `risked`, `ownListing`, `summary`, `ways`, `moves`, `trades`, `bills`,
 * `who`, `SafeMoneyStore`) to the pure SAFE MONEY engine, producing `Plug.safeMoney`.
 *
 * Reuses existing live calculations (`withdrawable`, `have`, `risked`, `bills`, `trades`, `ways`, `moves`)
 * with zero second sums and zero network requests of its own.
 */
import { coinName } from '@intafaced/contracts/coin-name';
import { PAR_ASSETS } from '../../../../features/money/screen/standing.ts';
import type { HurtAccount } from '../../../../features/trade/risk/hurt.ts';
import type { VenueMarket } from '../../../../features/trade/venue-api.ts';
import type { Bill, Dec, Known, Live, Trade, Who } from '../../../plug.ts';
import type { Line, MoneyMove } from '../../../plug/lines.ts';
import type { Move, Way } from '../../../plug/money.ts';
import type { SafeMoneyPart, SafeMoneyStatus, SafeMoveCheck } from '../../../plug/safe-money.ts';
import { written } from '../../money/cents.ts';
import type { Have } from '../../money/have.ts';
import { isVenueOrderWorking } from '../../orders/order-status.ts';
import { mmOf } from '../../risk/draft-impact.ts';
import { derive, type Get, type Pace, type Store } from '../../store.ts';
import { assessSafeStatus, checkSafeMove, safeLine } from './engine.ts';
import { divCeil, formatDec, SCALE } from './math.ts';
import { parseExactDec } from './target.ts';
import { spareOffer } from './spare.ts';
import { EMPTY_SAFE_SETTING, type SafeMoneyStore } from './store.ts';
import type { SafeAccountFacts, SafeMarketFact, SafeOrderFact, SafePositionFact, SafeWithdrawWayFact } from './types.ts';

const BPS_DIV = 10_000n;
const HOUR_SECONDS = 3_600n;
const PRICES_COUNT_EVERY_MS = 2_000;

const valueOf = <T>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);

function bpsToRateUp(bps: string | null | undefined, platformBps: string | null | undefined): string | null {
  const v = parseExactDec(bps, true);
  if (v === null) return null;
  let total = v;
  if (platformBps !== null && platformBps !== undefined) {
    const p = parseExactDec(platformBps, true);
    if (p === null) return null;
    total += p;
  }
  return total === 0n ? '0' : formatDec(divCeil(total, BPS_DIV));
}

function hourlyFundingOf(m: VenueMarket): string | null {
  if (m.kind === 'spot') return null;
  if (!m.funding.known) return null;
  const { rate, intervalSeconds } = m.funding.value;
  if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) return null;
  const r = parseExactDec(rate, false);
  if (r === null) return null;
  if (r === 0n) return '0';
  return formatDec((r * HOUR_SECONDS) / BigInt(Math.round(intervalSeconds)));
}

function mapMarkets(venueMarkets: readonly VenueMarket[] | null, platformFeeBps: string | null): readonly SafeMarketFact[] {
  if (!venueMarkets) return [];
  return venueMarkets.map((m): SafeMarketFact => {
    const isSpot = m.kind === 'spot';
    const dex = m.listedBy.known && m.listedBy.value.kind === 'hip3' ? m.listedBy.value.name : '';
    const rawTiers = !isSpot && m.marginTiers?.known ? m.marginTiers.value : null;
    const tiers =
      rawTiers && rawTiers.length > 0
        ? rawTiers.flatMap((t) => {
            const rate = parseExactDec(t.maintenanceRate, true);
            const ded = t.maintenanceDeduction === undefined && rawTiers.length === 1 ? 0n : parseExactDec(t.maintenanceDeduction, true);
            if (rate === null || ded === null) return [];
            return [
              {
                lowerBound: t.fromNotional,
                maxLeverage: Math.max(1, Math.floor(t.maxLeverageBps / 10_000)),
                maintenanceRate: formatDec(rate),
                maintenanceDeduction: formatDec(ded),
              },
            ];
          })
        : null;
    return {
      symbol: m.symbol,
      kind: isSpot ? 'spot' : 'perp',
      dex,
      collateralAsset: isSpot ? m.quoteAsset : m.marginAccount?.known ? m.marginAccount.value.collateralAsset : 'USDC',
      mark: m.mark.known ? m.mark.value : null,
      tickSize: m.tickSize,
      tiers: tiers && rawTiers && tiers.length === rawTiers.length ? tiers : null,
      takerFeeRate: m.takerFeeBps.known ? bpsToRateUp(m.takerFeeBps.value, platformFeeBps) : null,
      makerFeeRate: m.makerFeeBps.known ? bpsToRateUp(m.makerFeeBps.value, platformFeeBps) : null,
      hourlyFundingRate: hourlyFundingOf(m),
    };
  });
}

function reconstructMainCrossEquity(risked: HurtAccount | null, marketsBySymbol: ReadonlyMap<string, SafeMarketFact>): Dec | null {
  if (!risked || (risked.mode !== 'standard' && risked.mode !== 'unified')) return null;
  const avail = parseExactDec(risked.crossAvailable, false);
  if (avail === null) return null;
  let mmSum = 0n;
  for (const p of risked.positions) {
    if (p.marginMode !== 'cross') continue;
    const sz = parseExactDec(p.size, true);
    if (sz === null) return null;
    if (sz === 0n) continue;
    const m = marketsBySymbol.get(p.symbol);
    if (!m) return null;
    const inMain = risked.mode === 'unified' ? m.collateralAsset === 'USDC' : m.dex === '';
    if (!inMain) continue;
    const mk = parseExactDec(p.markPrice ?? m.mark, true);
    if (mk === null || mk <= 0n || !m.tiers || m.tiers.length === 0) return null;
    const ntl = (sz * mk + SCALE - 1n) / SCALE;
    mmSum += mmOf(m.tiers, ntl);
  }
  return formatDec(avail + mmSum);
}

function pickWithdrawWay(ways: readonly Way[] | null): SafeWithdrawWayFact | null {
  if (!ways) return null;
  const toWallet = ways.find((w) => w.from === 'trading' && w.to === 'wallet' && PAR_ASSETS.has(coinName(w.asset)));
  const toSpending = ways.find((w) => w.from === 'trading' && w.to === 'spending' && PAR_ASSETS.has(coinName(w.asset)));
  const chosen = toWallet && !toWallet.off ? toWallet : toSpending && !toSpending.off ? toSpending : (toWallet ?? toSpending ?? null);
  if (!chosen) return null;
  return {
    to: chosen.to === 'spending' ? 'spending' : 'wallet',
    fee: chosen.fee,
    least: chosen.least,
    most: chosen.most,
    off: chosen.off !== null,
  };
}

/** Undefined: what left isn't read. */
function lastWithdrawalAtOf(moves: readonly Move[] | null): number | null | undefined {
  if (!moves) return undefined;
  let latest: number | null = null;
  for (const m of moves) {
    if (m.from.where !== 'trading') continue;
    if (m.to.where !== 'wallet' && m.to.where !== 'spending') continue;
    if (m.state === 'came back' || m.state === 'stopped' || m.state === 'not credited') continue;
    if (latest === null || m.startedAt > latest) latest = m.startedAt;
  }
  return latest;
}

export interface SafeMoneyLiveDeps {
  readonly mode: () => 'practice' | 'test' | 'watching';
  readonly who: Live<Who>;
  readonly store: SafeMoneyStore;
  readonly bills: Live<readonly Bill[]>;
  readonly have: Live<Have>;
  readonly risked: (get: Get) => HurtAccount | null;
  readonly venueMarkets: (get: Get) => readonly VenueMarket[] | null;
  readonly tradingWithdrawable: (get: Get) => Dec | null;
  readonly tradingStays: (get: Get) => boolean;
  /** Something that decides how much may leave trading has not answered for the first time. */
  readonly tradingComing?: (get: Get) => boolean;
  readonly ways: Live<readonly Way[]>;
  readonly moves: Live<readonly Move[]>;
  /** Whether what left trading was read. A list that failed is only missing from `moves`, which then looks as if nothing had left. */
  readonly leftRead: Store<boolean>;
  /** Whether what came, went and was made explains what lies in trading. Asks the exchange, so it is only read when there is a profit to offer. */
  readonly explained: Store<boolean | 'loading'>;
  readonly trades: Live<readonly Trade[]>;
  readonly platformFeeBps: () => string | null;
  readonly moneyPreview: (draft: MoneyMove) => { readonly amount: Dec | null };
  /** Whether "Can I walk away?" would still pass once that much has left. Null: it doesn't now, or nobody can tell. */
  readonly goesWithout?: () => ((out: Dec) => boolean) | null;
  readonly saveError?: Live<string | null>;
  readonly retry?: () => void;
  readonly now?: () => number;
}

/** Build a pure `SafeAccountFacts` snapshot from the live stores. */
export function buildSafeFacts(get: Get, deps: SafeMoneyLiveDeps): SafeAccountFacts {
  const now = (deps.now ?? Date.now)();
  const whoNow = valueOf(get(deps.who));
  const signedIn = whoNow?.as === 'person';
  const settingKnown = get(deps.store);
  const setting = settingKnown.is === 'known' ? settingKnown.value : EMPTY_SAFE_SETTING;
  const billsKnown = get(deps.bills);
  const billsList = billsKnown.is === 'known' ? billsKnown.value : [];
  const settingUnreadReason =
    signedIn && (settingKnown.is === 'unknown' || settingKnown.is === 'old' || billsKnown.is === 'unknown' || billsKnown.is === 'old')
      ? ((settingKnown.is === 'unknown' ? settingKnown.why : undefined) ??
        (billsKnown.is === 'unknown' ? billsKnown.why : undefined) ??
        'Your safe money and bills can’t be read right now.')
      : null;
  const haveKnown = get(deps.have);
  const haveVal = haveKnown.is === 'known' || haveKnown.is === 'old' ? haveKnown.value : null;
  const haveFresh = haveKnown.is === 'known' && !haveKnown.value.stands;
  const risked = deps.risked(get);
  // Only those of their trades and orders count here. Told for all two hundred at every new price, this took longer than the check itself.
  const theirs = new Set([...(risked?.positions ?? []), ...(risked?.orders ?? [])].map(({ symbol }) => symbol));
  const markets = mapMarkets(deps.venueMarkets(get)?.filter(({ symbol }) => theirs.has(symbol)) ?? null, deps.platformFeeBps());
  const marketsBySymbol = new Map(markets.map((m) => [m.symbol, m]));

  const positions: readonly SafePositionFact[] | null = risked
    ? risked.positions.map((p): SafePositionFact => ({
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        markPrice: p.markPrice,
        marginMode: p.marginMode,
        leverage: Math.max(1, Math.floor(p.leverageBps / 10_000)),
        margin: p.margin,
        unrealisedPnl: p.unrealisedPnl,
        liquidationPrice: p.liquidationPrice.known
          ? { known: true, value: p.liquidationPrice.value }
          : p.liquidationPrice.none
            ? { known: false, none: true }
            : { known: false },
      }))
    : null;

  const orders: readonly SafeOrderFact[] | null =
    risked && risked.orders !== null
      ? risked.orders
          .filter((o) => isVenueOrderWorking(o.status))
          .map((o): SafeOrderFact => {
            const trig = o.trigger ?? null;
            const kind: SafeOrderFact['kind'] = trig ? (trig.role === 'take_profit' ? 'target' : 'stop') : 'limit';
            const lockedIsUsd = o.lockedAsset === '' || PAR_ASSETS.has(coinName(o.lockedAsset));
            return {
              id: o.venueClientOrderId ?? o.venueOrderId ?? `${o.symbol}:${o.side}:${o.price}`,
              symbol: o.symbol,
              side: o.side,
              kind,
              remaining: o.remaining,
              price: o.price,
              reduceOnly: o.reduceOnly,
              lockedMargin: lockedIsUsd && o.locked && o.locked !== '0' ? o.locked : null,
              ...(o.waitsForEntry ? { waitsForEntry: true } : {}),
            };
          })
      : null;

  const ways = valueOf(get(deps.ways));
  const moves = valueOf(get(deps.moves));
  const tradesKnown = get(deps.trades);
  const recentTrades = tradesKnown.is === 'known' || tradesKnown.is === 'old' ? tradesKnown.value : null;
  const tradingPlace = haveVal?.places.find((p) => p.where === 'trading' && !p.aside) ?? null;

  return {
    now,
    signedIn,
    mode: deps.mode(),
    explicitTarget: setting.target,
    ...(setting.pots ? { pots: setting.pots } : {}),
    bills: billsList,
    settingUnreadReason,
    haveFresh,
    copied: haveVal?.copied === true,
    places: haveVal?.places ?? null,
    holdings: haveVal ? written(haveVal).holdings : null,
    gaps: haveVal?.gaps ?? null,
    accountMode: risked?.mode ?? null,
    tradingStays: deps.tradingStays(get),
    tradingWithdrawable: deps.tradingWithdrawable(get),
    inTradingValue: tradingPlace && tradingPlace.read !== 'unknown' ? tradingPlace.value : null,
    mainCrossPoolEquity: reconstructMainCrossEquity(risked, marketsBySymbol),
    positions,
    orders,
    markets,
    withdrawWay: pickWithdrawWay(ways),
    recentTrades,
    winHandledAt: setting.winHandledAt,
    lastWithdrawalToSafeAt: get(deps.leftRead) ? lastWithdrawalAtOf(moves) : undefined,
  };
}

/** Create the live `SafeMoneyPart` attached to `Plug.safeMoney`. */
export function createSafeMoneyPart(deps: SafeMoneyLiveDeps): SafeMoneyPart {
  const reading: Get = (store) => store.read();
  /**
   * What somebody has is worth something else at each new price, and safe money then nearly always says the same. What they set, sent or traded, and
   * what was read for the first time, counts at once.
   */
  const pace: Pace = {
    everyMs: PRICES_COUNT_EVERY_MS,
    but: derive((get): readonly unknown[] => {
      const haveNow = get(deps.have);
      const value = valueOf(haveNow);
      const settled = get(deps.trades);
      const told = [deps.who, deps.bills, deps.store, deps.store.silence, deps.ways, deps.moves, deps.leftRead].map((one) =>
        get<unknown>(one),
      );
      const read = [
        haveNow.is,
        value?.stands,
        value?.copied,
        settled.is,
        valueOf(settled)?.length,
        deps.tradingStays(get),
        deps.tradingComing?.(get),
      ];
      return [told, read, deps.risked(get)?.orders];
    }),
  };

  const status: Live<SafeMoneyStatus> = derive((get): Known<SafeMoneyStatus> => {
    const whoNow = get(deps.who);
    const billsNow = get(deps.bills);
    const settingNow = get(deps.store);
    const haveNow = get(deps.have);
    const at = haveNow.is === 'known' || haveNow.is === 'old' ? haveNow.at : 0;
    const isPerson = (whoNow.is === 'known' || whoNow.is === 'old') && whoNow.value.as === 'person';
    if (isPerson && (settingNow.is === 'loading' || billsNow.is === 'loading')) {
      return { is: 'loading' };
    }
    if (isPerson && (settingNow.is === 'unknown' || settingNow.is === 'old' || billsNow.is === 'unknown' || billsNow.is === 'old')) {
      const why =
        (settingNow.is === 'unknown' ? settingNow.why : undefined) ??
        (billsNow.is === 'unknown' ? billsNow.why : undefined) ??
        'Your safe money and bills can’t be read right now.';
      return { is: 'unknown', why };
    }
    const value = assessSafeStatus(buildSafeFacts(get, deps));
    const set = value.target !== null && value.target !== '0';
    const coming =
      isPerson &&
      set &&
      !value.covered &&
      (haveNow.is === 'loading' ||
        haveNow.is === 'old' ||
        (value.moveOffer === null && (get(deps.ways).is === 'loading' || deps.tradingComing?.(get) === true)));
    return { is: 'known', value: coming ? { ...value, coming } : value, at };
  }, pace);

  const line: Live<Line | null> = derive((get): Known<Line | null> => {
    const whoNow = get(deps.who);
    const billsNow = get(deps.bills);
    const settingNow = get(deps.store);
    const haveNow = get(deps.have);
    const at = haveNow.is === 'known' || haveNow.is === 'old' ? haveNow.at : 0;
    // Stay completely silent while the account, bills, safe-money setting, or balances are still loading.
    if (
      whoNow.is === 'loading' ||
      billsNow.is === 'loading' ||
      settingNow.is === 'loading' ||
      haveNow.is === 'loading' ||
      (haveNow.is === 'known' && haveNow.value.stands)
    ) {
      return { is: 'known', value: null, at };
    }
    const facts = buildSafeFacts(get, deps);
    const silKnown = get(deps.store.silence);
    const silence = silKnown.is === 'known' || silKnown.is === 'old' ? silKnown.value : { ignored: {} };
    const said = safeLine(facts, silence);
    // money left that no list tells of, so nobody knows how much of the profit went with it
    const sure = said?.moment !== 'win' || get(deps.explained);
    const value = sure === true ? said : safeLine({ ...facts, lastWithdrawalToSafeAt: undefined }, silence);
    // Home keeps the place of a sentence that is still being read
    return sure === 'loading' && !value ? { is: 'loading' } : { is: 'known', value, at };
  }, pace);

  return {
    setting: deps.store,
    status,
    line,
    setTarget: (amount) => deps.store.setTarget(amount, (deps.now ?? Date.now)()),
    addPot: (name, amount) => deps.store.addPot?.(name, amount, (deps.now ?? Date.now)()) ?? false,
    removePot: (id) => deps.store.removePot?.(id, (deps.now ?? Date.now)()) ?? false,
    checkMove(draft: MoneyMove | null): SafeMoveCheck {
      const facts = buildSafeFacts(reading, deps);
      if (!draft) return checkSafeMove(facts, null);
      const settingNow = deps.store.read();
      const billsNow = deps.bills.read();
      const loadingUnread =
        facts.signedIn && !facts.settingUnreadReason && (settingNow.is === 'loading' || billsNow.is === 'loading')
          ? 'Your safe money and bills are still loading.'
          : facts.settingUnreadReason;
      const checkedFacts = loadingUnread === facts.settingUnreadReason ? facts : { ...facts, settingUnreadReason: loadingUnread };
      const resolvedAmount = draft.amount === 'all' ? deps.moneyPreview(draft).amount : draft.amount;
      return checkSafeMove(checkedFacts, {
        do: draft.do,
        asset: draft.asset,
        amount: resolvedAmount,
        from: draft.from,
        to: draft.to,
      });
    },
    spare() {
      const holds = deps.goesWithout?.() ?? null;
      return holds && spareOffer(buildSafeFacts(reading, deps), holds);
    },
    dismiss: (l) => deps.store.dismiss(l, (deps.now ?? Date.now)()),
    markWinHandled: (at) => deps.store.markWinHandled(at ?? (deps.now ?? Date.now)()),
    ...(deps.saveError ? { saveError: deps.saveError } : {}),
    ...(deps.retry ? { retry: deps.retry } : {}),
  };
}
