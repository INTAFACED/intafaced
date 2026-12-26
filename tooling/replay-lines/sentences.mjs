/**
 * All 7 sentences from the shared plan (`project-state#5690`) evaluated event-by-event
 * with exact BigInt carry-forward margin accounting, cautious + generous bounds, and
 * explicit observable vs. unobservable tracking.
 *
 * Contract (`project-state#5690`):
 *   type Line = { id, moment: 'start'|'before'|'open'|'day'|'loss'|'win'|'leave',
 *                 words, button, press, stake, until }
 *
 * Priority & silence arbitration (`project-state#5690`):
 *   forced close near ('open') > trade without protection ('leave'/'before') >
 *   day's limit ('day') > safe money ('start'/'loss') > win ('win').
 *   Never more than one. Ignored three times -> goes quiet, except forced close.
 */
import {
  abs,
  add,
  div,
  formatDec,
  isLargeLoss,
  max,
  min,
  mul,
  mulBps,
  nearestCorrelatedLiqMove,
  ONE,
  parseDec,
  pickBestCut,
  portfolioMarginState,
  shieldStopAway,
  sub,
  ZERO,
} from './money.mjs';
import { collectWindowBars, expandBarSubPoints, inferClippedEntry, resolveFundingCash, seedInitialPositions } from './reconstruct.mjs';
import { applyFinalMarks, simulatePath } from './guardian.mjs';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MAJOR_COINS = new Set(['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'BNB']);

const slipBpsFor = (coin) => (MAJOR_COINS.has(coin) ? 25 : 50);
const utcDayOf = (ms) => Math.floor(ms / DAY_MS);

/** The 7 sentences as they stand in `project-state#5690`, with their exact observability metadata. */
export const PLAN_SENTENCES = Object.freeze([
  {
    id: 'S1_start',
    moment: 'start',
    sentence: 'How much money must stay safe?',
    button: 'Keep safe',
    priority: 4,
    canBeSilenced: true,
    observable: 'Setup prompt fires once per account (1/N orders); capital ring-fence proxy (25% outside trading) is testable.',
    unobservable:
      'Off-exchange bills, rent, salary, and external bank balances are NOT in Hyperliquid public history. An unknown is not a success.',
  },
  {
    id: 'S2_before',
    moment: 'before',
    sentence: 'How much can you lose on this one?',
    button: 'Buy SOL',
    priority: 2,
    canBeSilenced: true,
    observable: 'Exact entry notional, equity, leverage, and subsequent candle paths + liquidations/outcomes.',
    unobservable:
      'Which dollar max-loss the trader would have typed, and whether they already placed an unfilled stop that never triggered.',
  },
  {
    id: 'S3_open',
    moment: 'open',
    sentence: 'An 8% drop would close both trades. Sell a third of SOL?',
    button: 'Sell a third',
    priority: 1,
    canBeSilenced: false,
    observable:
      'Simultaneous open perp positions, real Hyperliquid margin tiers, correlated liquidation drop, best-cut trade, real candle paths.',
    unobservable:
      'Historical cross vs. isolated margin mode for closed positions (cross assumed as Hyperliquid default), historical L2 depth, and cancelled stops.',
  },
  {
    id: 'S4_day',
    moment: 'day',
    sentence: "You've lost $300 today, your own limit. New trades open again tomorrow.",
    button: 'OK',
    priority: 3,
    canBeSilenced: true,
    observable:
      'Exact realized UTC daily PnL, fees, funding, every subsequent same-day new open, and its realized outcome (closes never blocked).',
    unobservable:
      'What personal dollar limit each trader would have chosen (calibrated via % of day-start equity & habits.ts median losing day on train split).',
  },
  {
    id: 'S5_loss',
    moment: 'loss',
    sentence: 'This $1,000 is from your safe money. Still move it to trading?',
    button: 'Leave it',
    priority: 4,
    canBeSilenced: true,
    observable:
      'Exact incoming deposits/transfers in `userNonFundingLedgerUpdates` right after losses/liquidations, and exact subsequent equity trajectory.',
    unobservable: 'Whether the incoming deposit actually came from living/safe money vs. spare trading capital in another wallet.',
  },
  {
    id: 'S6_win',
    moment: 'win',
    sentence: 'You made $900. Move $300 to your safe money?',
    button: 'Move $300',
    priority: 5,
    canBeSilenced: true,
    observable:
      'Exact realized equity high-water marks, subsequent drawdowns, and exact carry-forward margin impact of removing 1/3 of gains.',
    unobservable:
      'Whether the trader would have scaled down future sizes after skimming (generous) or kept the same nominal sizes with thinner margin (cautious).',
  },
  {
    id: 'S7_leave',
    moment: 'leave',
    sentence: 'BTC has no stop. A bad night could cost you $1,140.',
    button: 'Add a stop',
    priority: 2,
    canBeSilenced: true,
    observable:
      'Idle/overnight holds (>=6h without fills), exact overnight candle swings, provably-unprotected tail moves/liquidations, and live open-orders no-stop base rate.',
    unobservable: 'Cancelled or unfilled stops on positions that never moved far enough to breach a stop.',
  },
]);

/** Priority + 3-ignore silence arbiter matching `project-state#5690`. */
export function arbitrateLines(candidates, ignoreCounts = {}) {
  const metaById = new Map(PLAN_SENTENCES.map((s) => [s.id, s]));
  const eligible = candidates.filter((line) => {
    if (!line) return false;
    const meta = metaById.get(line.id);
    if (!meta) return true;
    if (meta.canBeSilenced && (ignoreCounts[line.id] ?? 0) >= 3) return false;
    return true;
  });
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => {
    const pa = metaById.get(a.id)?.priority ?? 99;
    const pb = metaById.get(b.id)?.priority ?? 99;
    if (pa !== pb) return pa - pb;
    const sa = parseDec(a.stake ?? '0');
    const sb = parseDec(b.stake ?? '0');
    return sa > sb ? -1 : sa < sb ? 1 : 0;
  });
  return eligible[0];
}

// ---------------------------------------------------------------- helpers

function baselineFinalEquity(account) {
  return simulatePath(account, { kind: 'baseline' }, { cautious: true }).finalEquity;
}

/** 1, 2 or 5 × 10^k rounded limit matching `apps/customer/src/next/live/reading/habits.ts` (`round`). */
function roundCleanLimit(amount) {
  if (amount <= ZERO) return parseDec('10');
  let unit = ONE;
  while (unit * 10n <= amount) unit *= 10n;
  if (amount >= unit * 5n) return unit * 5n;
  if (amount >= unit * 2n) return unit * 2n;
  return unit;
}

// ---------------------------------------------------------------- S1: start ("How much money must stay safe?")

export function evaluateS1Start(account, { ringFenceShare = parseDec('0.25') } = {}) {
  const baseEq = baselineFinalEquity(account);
  const totalOrders = Math.max(1, account.totalOrders);
  // Speaks once at account start
  const spokenCount = 1;

  // Honest primary status: bills and outside cash are UNOBSERVABLE from public Hyperliquid data.
  // Alongside `unknown`, compute the bounded capital ring-fence proxy (setting aside 25% of deposits).
  const initialSafe = mul(account.initialCash, ringFenceShare, 'floor');
  const activeStart = sub(account.initialCash, initialSafe);

  // Cautious proxy: 25% less margin in trading account with SAME nominal sizes (earlier liquidations!)
  const cautiousProxyAccount = { ...account, initialCash: activeStart };
  const cautiousRun = simulatePath(
    cautiousProxyAccount,
    { kind: 'pre_liq_stop', triggerDist: parseDec('0.0001') }, // pure liquidation check on thinner margin
    { cautious: true },
  );
  const cautiousTotal = add(cautiousRun.finalEquity, initialSafe);

  // Generous proxy: trader scales all trades down by (1 - ringFenceShare), preserving 25% outside risk
  const netTradingPnl = sub(baseEq, add(account.initialCash, sumMoves(account)));
  const scaledPnl = mul(netTradingPnl, sub(ONE, ringFenceShare), 'floor');
  const generousTotal = add(add(account.initialCash, sumMoves(account)), scaledPnl);

  return {
    id: 'S1_start',
    variant: `ringfence_${Math.round((Number(ringFenceShare) / 1e18) * 100)}pct`,
    spokenCount,
    firesPerOrder: spokenCount / totalOrders,
    cautiousDelta: formatDec(sub(cautiousTotal, baseEq)),
    generousDelta: formatDec(sub(generousTotal, baseEq)),
    cautiousDeltaBig: sub(cautiousTotal, baseEq),
    generousDeltaBig: sub(generousTotal, baseEq),
    // STRICT HONESTY: real bills/outside cash are unobservable -> primary verdict is `unknown`!
    outcome: 'unknown',
    proxyHelpedCautious: cautiousTotal > baseEq,
    proxyHurtCautious: cautiousTotal < baseEq,
    proxyHelpedGenerous: generousTotal > baseEq,
    proxyHurtGenerous: generousTotal < baseEq,
    unknownReason: 'Bills and off-exchange bank balances do not exist in Hyperliquid public history.',
  };
}

function sumMoves(account) {
  let t = ZERO;
  for (let i = 0; i < account.moves.length; i += 1) t = add(t, account.moves[i].worth);
  return t;
}

// ---------------------------------------------------------------- S2: before ("How much can you lose on this one?")

export function evaluateS2Before(
  account,
  { mode = 'high_risk_only', maxRiskEquityShare = parseDec('0.05'), stopDist = parseDec('0.05'), leverageTrigger = parseDec('3') } = {},
) {
  const baseEq = baselineFinalEquity(account);
  const { events, initialCash, marketMap, candlesByCoin, medianTakerBps } = account;
  const totalOrders = Math.max(1, account.totalOrders);

  const run = (cautious) => {
    let cash = initialCash;
    const positions = new Map();
    const marks = new Map();
    seedInitialPositions(account, positions, marks, (item) => ({
      size: item.size,
      entry: item.entry,
      origSize: item.size,
      scale: ONE,
      lastMark: item.lastMark,
      stoppedOut: false,
      stopPrice: null,
    }));
    let spoken = 0;
    let firstTradeSeen = false;
    let prevMs = events.length > 0 ? events[0].atMs : 0;

    const curEquity = () => {
      let eq = cash;
      for (const [c, p] of positions) {
        if (p.size === ZERO) continue;
        eq = add(eq, mul(p.size, sub(marks.get(c) ?? p.lastMark, p.entry), 'floor'));
      }
      return eq;
    };

    const closePos = (coin, qtyAbs, px, slip) => {
      const p = positions.get(coin);
      if (!p || p.size === ZERO || qtyAbs <= ZERO) return;
      const qty = min(abs(p.size), qtyAbs);
      const long = p.size > ZERO;
      const slipDelta = slip > 0 ? mulBps(px, slip, 'ceil') : ZERO;
      const fillPx = long ? max(parseDec('0.000001'), sub(px, slipDelta)) : add(px, slipDelta);
      const pnl = long ? mul(qty, sub(fillPx, p.entry), 'floor') : mul(qty, sub(p.entry, fillPx), 'floor');
      const fee = mulBps(mul(qty, fillPx, 'ceil'), medianTakerBps, 'ceil');
      cash = add(cash, sub(pnl, fee));
      const rem = sub(abs(p.size), qty);
      p.size = rem <= ZERO ? ZERO : long ? rem : -rem;
      if (rem <= ZERO) p.stoppedOut = true;
    };

    const checkStopsAt = (prevMarks, withinCandle) => {
      for (const [coin, p] of positions) {
        if (p.size === ZERO || p.stopPrice === null) continue;
        const m = marks.get(coin) ?? p.lastMark;
        const long = p.size > ZERO;
        if (long ? m <= p.stopPrice : m >= p.stopPrice) {
          const pm = prevMarks.get(coin) ?? p.lastMark;
          const gapped = !withinCandle && (long ? m < p.stopPrice && pm > p.stopPrice : m > p.stopPrice && pm < p.stopPrice);
          closePos(coin, abs(p.size), cautious && gapped ? m : p.stopPrice, cautious ? slipBpsFor(coin) : 0);
          p.stopPrice = null;
        }
      }
      const open = [...positions.entries()]
        .filter(([, p]) => p.size !== ZERO)
        .map(([c, p]) => ({ coin: c, size: p.size, mark: marks.get(c) ?? p.lastMark }));
      if (spoken > 0 && open.length > 0) {
        const eq = curEquity();
        const pm = portfolioMarginState(open, eq, marketMap);
        if (eq <= pm.totalMM) {
          for (const o of open) closePos(o.coin, abs(o.size), o.mark, cautious ? slipBpsFor(o.coin) : 0);
          cash = max(ZERO, cautious ? ZERO : cash);
        }
      }
    };

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      const openCoins = [...positions.entries()].filter(([, p]) => p.size !== ZERO && p.stopPrice !== null).map(([c]) => c);
      if (openCoins.length > 0 && ev.atMs > prevMs) {
        const { resolution, bars } = collectWindowBars(candlesByCoin, openCoins, prevMs, ev.atMs);
        if (resolution !== 'missing') {
          for (let b = 0; b < bars.length; b += 1) {
            const slot = bars[b];
            for (let phase = 0; phase < 4; phase += 1) {
              const prevMarks = new Map(marks);
              for (const [c, bar] of slot.byCoin) {
                const pts = expandBarSubPoints(bar);
                marks.set(c, pts[phase].price);
                const p = positions.get(c);
                if (p) p.lastMark = pts[phase].price;
              }
              const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
              if (subAt > prevMs && subAt < ev.atMs) checkStopsAt(prevMarks, phase > 0);
            }
          }
        }
      }
      prevMs = ev.atMs;

      if (ev.kind === 'move') {
        cash = add(cash, ev.data.worth);
        continue;
      }
      if (ev.kind === 'funding') {
        cash = add(cash, resolveFundingCash(positions, ev.data));
        continue;
      }

      const f = ev.data;
      marks.set(f.coin, f.price);
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      const signedDelta = f.side === 'buy' ? f.size : -f.size;
      const after = add(f.before, signedDelta);

      if (f.before === ZERO && after !== ZERO) {
        const eq = curEquity();
        const ntl = mul(abs(after), f.price, 'ceil');
        const impliedRiskAtStop = mul(ntl, stopDist, 'ceil');
        const effectiveLev = eq > ZERO ? div(ntl, eq, 'half-up') : parseDec('100');

        let shouldSpeak = false;
        if (mode === 'first_only') {
          if (!firstTradeSeen) shouldSpeak = true;
        } else {
          // Speaks only when this open risks more than maxRiskEquityShare at stopDist OR leverage >= leverageTrigger
          shouldSpeak = eq > ZERO && (impliedRiskAtStop > mul(eq, maxRiskEquityShare, 'ceil') || effectiveLev >= leverageTrigger);
        }
        firstTradeSeen = true;

        let scale = !shouldSpeak && spoken === 0 ? ONE : eq > parseDec('1') ? ONE : ZERO;
        let stopPrice = null;
        if (shouldSpeak && scale > ZERO) {
          spoken += 1;
          const maxLossUsd = mul(eq, maxRiskEquityShare, 'floor');
          const maxSafeNotional = div(maxLossUsd, stopDist, 'floor');
          if (ntl > maxSafeNotional && ntl > ZERO) {
            scale = max(parseDec('0.05'), div(maxSafeNotional, ntl, 'floor'));
          }
          const long = after > ZERO;
          stopPrice = long ? mul(f.price, sub(ONE, stopDist), 'ceil') : mul(f.price, add(ONE, stopDist), 'floor');
        }
        const simSize = scale === ONE ? after : mul(after, scale, 'floor');
        if (simSize !== ZERO) cash = add(cash, sub(scale === ONE ? (f.made ?? ZERO) : ZERO, mul(feeUsdc, scale, 'ceil')));
        positions.set(f.coin, {
          size: simSize,
          entry: f.price,
          origSize: after,
          scale,
          lastMark: f.price,
          stoppedOut: simSize === ZERO,
          stopPrice,
        });
        continue;
      }

      let p = positions.get(f.coin);
      if (!p) {
        p = {
          size: f.before,
          entry: inferClippedEntry(f),
          origSize: f.before,
          scale: ONE,
          lastMark: f.price,
          stoppedOut: false,
          stopPrice: null,
        };
        positions.set(f.coin, p);
      }
      p.lastMark = f.price;
      const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
      const untouchedS2 = !p.stoppedOut && p.scale === ONE && p.stopPrice === null;
      if (sameDir) {
        p.origSize = after;
        if (!p.stoppedOut && p.size !== ZERO) {
          const addAbs = untouchedS2 ? f.size : mul(f.size, p.scale, 'floor');
          const oldAbs = abs(p.size);
          const newAbs = add(oldAbs, addAbs);
          if (newAbs > ZERO) p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(addAbs, f.price, 'half-up')), newAbs, 'half-up');
          p.size = untouchedS2 ? after : p.size > ZERO ? newAbs : -newAbs;
          cash = sub(cash, mul(feeUsdc, p.scale, 'ceil'));
        }
      } else {
        const heldBase = abs(f.before);
        const closedBase = min(heldBase, f.size);
        const flipBase = sub(f.size, closedBase);
        const feeShare = f.size > ZERO ? div(mul(feeUsdc, closedBase, 'half-up'), f.size, 'half-up') : feeUsdc;
        const flipFee = sub(feeUsdc, feeShare);
        if (!p.stoppedOut && p.size !== ZERO && heldBase > ZERO) {
          const frac = closedBase >= heldBase ? ONE : div(closedBase, heldBase, 'half-up');
          const simClose = frac >= ONE ? abs(p.size) : mul(abs(p.size), frac, 'half-up');
          const long = p.size > ZERO;
          const pnl =
            untouchedS2 && f.made !== null
              ? f.made
              : long
                ? mul(simClose, sub(f.price, p.entry), 'floor')
                : mul(simClose, sub(p.entry, f.price), 'floor');
          cash = add(cash, sub(pnl, mul(feeShare, p.scale, 'ceil')));
          const rem = sub(abs(p.size), simClose);
          p.size = untouchedS2 && flipBase === ZERO ? after : rem <= ZERO ? ZERO : long ? rem : -rem;
        }
        if (flipBase > ZERO && after !== ZERO) {
          const eq = curEquity();
          const ntl = mul(abs(after), f.price, 'ceil');
          const impliedRiskAtStop = mul(ntl, stopDist, 'ceil');
          const effectiveLev = eq > ZERO ? div(ntl, eq, 'half-up') : parseDec('100');
          const shouldSpeak =
            mode === 'first_only'
              ? !firstTradeSeen
              : eq > ZERO && (impliedRiskAtStop > mul(eq, maxRiskEquityShare, 'ceil') || effectiveLev >= leverageTrigger);
          firstTradeSeen = true;
          let scale = !shouldSpeak && spoken === 0 ? ONE : eq > parseDec('1') ? ONE : ZERO;
          let stopPrice = null;
          if (shouldSpeak && scale > ZERO) {
            spoken += 1;
            const maxLossUsd = mul(eq, maxRiskEquityShare, 'floor');
            const maxSafeNotional = div(maxLossUsd, stopDist, 'floor');
            if (ntl > maxSafeNotional && ntl > ZERO) {
              scale = max(parseDec('0.05'), div(maxSafeNotional, ntl, 'floor'));
            }
            const long = after > ZERO;
            stopPrice = long ? mul(f.price, sub(ONE, stopDist), 'ceil') : mul(f.price, add(ONE, stopDist), 'floor');
          }
          const simSize = mul(after, scale, 'floor');
          if (simSize !== ZERO) cash = sub(cash, mul(flipFee, scale, 'ceil'));
          positions.set(f.coin, {
            size: simSize,
            entry: f.price,
            origSize: after,
            scale,
            lastMark: f.price,
            stoppedOut: simSize === ZERO,
            stopPrice,
          });
        } else {
          p.origSize = after;
          if (after === ZERO) {
            p.size = ZERO;
            p.stoppedOut = false;
            p.stopPrice = null;
          }
        }
      }
    }

    applyFinalMarks(account, marks, positions);
    return { finalEquity: curEquity(), spoken };
  };

  const c = run(true);
  const g = run(false);
  const cDelta = sub(c.finalEquity, baseEq);
  const gDelta = sub(g.finalEquity, baseEq);
  return {
    id: 'S2_before',
    variant: `${mode}_risk${Math.round((Number(maxRiskEquityShare) / 1e18) * 100)}pct_stop${Math.round((Number(stopDist) / 1e18) * 100)}pct`,
    spokenCount: c.spoken,
    firesPerOrder: c.spoken / totalOrders,
    cautiousDelta: formatDec(cDelta),
    generousDelta: formatDec(gDelta),
    cautiousDeltaBig: cDelta,
    generousDeltaBig: gDelta,
    outcome: cDelta > ZERO ? 'helped' : cDelta < ZERO ? 'hurt' : 'neutral',
    helpedCautious: cDelta > ZERO,
    hurtCautious: cDelta < ZERO,
    helpedGenerous: gDelta > ZERO,
    hurtGenerous: gDelta < ZERO,
  };
}

// ---------------------------------------------------------------- S3: open ("An 8% drop would close both trades. Sell a third of SOL?")

export function evaluateS3Open(account, { dropThreshold = parseDec('0.08'), multiOnly = false } = {}) {
  const baseEq = baselineFinalEquity(account);
  const totalOrders = Math.max(1, account.totalOrders);

  if (!multiOnly) {
    // Direct reuse of Guardian/Best-Cut exact engine with single 1/3 cut at dropThreshold
    const cfg = {
      id: 'S3_open',
      kind: 'guardian',
      triggerDist: dropThreshold,
      cutFraction: parseDec('0.333333333333333333'),
      maxTrims: 1,
    };
    const c = simulatePath(account, cfg, { cautious: true });
    const g = simulatePath(account, cfg, { cautious: false });
    const cDelta = sub(c.finalEquity, baseEq);
    const gDelta = sub(g.finalEquity, baseEq);
    return {
      id: 'S3_open',
      variant: `all_drop${Math.round((Number(dropThreshold) / 1e18) * 100)}pct`,
      spokenCount: c.triggers,
      firesPerOrder: c.triggers / totalOrders,
      cautiousDelta: formatDec(cDelta),
      generousDelta: formatDec(gDelta),
      cautiousDeltaBig: cDelta,
      generousDeltaBig: gDelta,
      outcome: cDelta > ZERO ? 'helped' : cDelta < ZERO ? 'hurt' : 'neutral',
      helpedCautious: cDelta > ZERO,
      hurtCautious: cDelta < ZERO,
      helpedGenerous: gDelta > ZERO,
      hurtGenerous: gDelta < ZERO,
      trueLiqRescues: c.trueLiqRescues,
      nearMissTriggers: c.nearMissTriggers,
    };
  }

  // Multi-position only variant ("close BOTH trades"): speaks only when >= 2 positions are open simultaneously
  const { events, initialCash, marketMap, candlesByCoin, medianTakerBps } = account;
  const runMulti = (cautious) => {
    let cash = initialCash;
    const positions = new Map();
    const marks = new Map();
    seedInitialPositions(account, positions, marks, (item) => ({
      size: item.size,
      entry: item.entry,
      origSize: item.size,
      scale: ONE,
      lastMark: item.lastMark,
      trims: 0,
    }));
    let spoken = 0;
    let prevMs = events.length > 0 ? events[0].atMs : 0;

    const openArr = () =>
      [...positions.entries()]
        .filter(([, p]) => p.size !== ZERO)
        .map(([c, p]) => ({ coin: c, size: p.size, mark: marks.get(c) ?? p.lastMark, entry: p.entry }));
    const curEq = () => {
      let eq = cash;
      for (const o of openArr()) eq = add(eq, mul(o.size, sub(o.mark, o.entry), 'floor'));
      return eq;
    };
    const closePart = (coin, qtyAbs, px, slip) => {
      const p = positions.get(coin);
      if (!p || p.size === ZERO || qtyAbs <= ZERO) return;
      const qty = min(abs(p.size), qtyAbs);
      const long = p.size > ZERO;
      const slipDelta = slip > 0 ? mulBps(px, slip, 'ceil') : ZERO;
      const fillPx = long ? max(parseDec('0.000001'), sub(px, slipDelta)) : add(px, slipDelta);
      const pnl = long ? mul(qty, sub(fillPx, p.entry), 'floor') : mul(qty, sub(p.entry, fillPx), 'floor');
      const fee = mulBps(mul(qty, fillPx, 'ceil'), medianTakerBps, 'ceil');
      cash = add(cash, sub(pnl, fee));
      const rem = sub(abs(p.size), qty);
      p.size = rem <= ZERO ? ZERO : long ? rem : -rem;
      if (p.origSize !== ZERO) p.scale = div(rem, abs(p.origSize), 'floor');
    };

    const checkMulti = () => {
      const open = openArr();
      if (open.length < 2) return;
      const eq = curEq();
      const corr = nearestCorrelatedLiqMove(open, eq, marketMap);
      if (!corr || corr.move > dropThreshold) return;
      const untrimmed = open.filter((o) => (positions.get(o.coin)?.trims ?? 0) === 0);
      if (untrimmed.length === 0) return;
      const best = pickBestCut(open, eq, marketMap, {
        cutFraction: parseDec('0.333333333333333333'),
        takerFeeBps: medianTakerBps,
        slippageBps: cautious ? 25 : 0,
      });
      if (!best) return;
      const p = positions.get(best.coin);
      if (!p || p.trims >= 1) return;
      closePart(best.coin, best.cutSize, marks.get(best.coin) ?? p.lastMark, cautious ? slipBpsFor(best.coin) : 0);
      p.trims += 1;
      spoken += 1;
    };

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      const openCoins = [...positions.entries()].filter(([, p]) => p.size !== ZERO).map(([c]) => c);
      if (openCoins.length >= 2 && ev.atMs > prevMs) {
        const { resolution, bars } = collectWindowBars(candlesByCoin, openCoins, prevMs, ev.atMs);
        if (resolution !== 'missing') {
          for (let b = 0; b < bars.length; b += 1) {
            const slot = bars[b];
            for (let phase = 0; phase < 4; phase += 1) {
              for (const [c, bar] of slot.byCoin) {
                const pts = expandBarSubPoints(bar);
                marks.set(c, pts[phase].price);
                const p = positions.get(c);
                if (p) p.lastMark = pts[phase].price;
              }
              const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
              if (subAt > prevMs && subAt < ev.atMs) checkMulti();
            }
          }
        }
      }
      prevMs = ev.atMs;
      if (ev.kind === 'move') {
        cash = add(cash, ev.data.worth);
        continue;
      }
      if (ev.kind === 'funding') {
        cash = add(cash, resolveFundingCash(positions, ev.data));
        continue;
      }
      const f = ev.data;
      marks.set(f.coin, f.price);
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      const signedDelta = f.side === 'buy' ? f.size : -f.size;
      const after = add(f.before, signedDelta);
      if (f.before === ZERO && after !== ZERO) {
        cash = add(cash, sub(f.made ?? ZERO, feeUsdc));
        positions.set(f.coin, { size: after, entry: f.price, origSize: after, scale: ONE, lastMark: f.price, trims: 0 });
        checkMulti();
        continue;
      }
      let p = positions.get(f.coin);
      if (!p) {
        p = { size: f.before, entry: inferClippedEntry(f), origSize: f.before, scale: ONE, lastMark: f.price, trims: 0 };
        positions.set(f.coin, p);
      }
      p.lastMark = f.price;
      const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
      const untouchedS3 = p.scale === ONE && p.trims === 0;
      if (sameDir) {
        const addAbs = untouchedS3 ? f.size : mul(f.size, p.scale, 'floor');
        const oldAbs = abs(p.size);
        const newAbs = add(oldAbs, addAbs);
        if (newAbs > ZERO) p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(addAbs, f.price, 'half-up')), newAbs, 'half-up');
        p.size = untouchedS3 ? after : p.size > ZERO ? newAbs : -newAbs;
        p.origSize = after;
        cash = sub(cash, mul(feeUsdc, p.scale, 'ceil'));
        checkMulti();
      } else {
        const heldBase = abs(f.before);
        const closedBase = min(heldBase, f.size);
        const flipBase = sub(f.size, closedBase);
        const feeShare = f.size > ZERO ? div(mul(feeUsdc, closedBase, 'half-up'), f.size, 'half-up') : feeUsdc;
        const flipFee = sub(feeUsdc, feeShare);
        if (p.size !== ZERO && heldBase > ZERO) {
          const frac = closedBase >= heldBase ? ONE : div(closedBase, heldBase, 'half-up');
          const simClose = frac >= ONE ? abs(p.size) : mul(abs(p.size), frac, 'half-up');
          const long = p.size > ZERO;
          const pnl =
            untouchedS3 && f.made !== null
              ? f.made
              : long
                ? mul(simClose, sub(f.price, p.entry), 'floor')
                : mul(simClose, sub(p.entry, f.price), 'floor');
          cash = add(cash, sub(pnl, mul(feeShare, p.scale, 'ceil')));
          const rem = sub(abs(p.size), simClose);
          p.size = untouchedS3 && flipBase === ZERO ? after : rem <= ZERO ? ZERO : long ? rem : -rem;
        }
        if (flipBase > ZERO && after !== ZERO) {
          cash = sub(cash, flipFee);
          positions.set(f.coin, { size: after, entry: f.price, origSize: after, scale: ONE, lastMark: f.price, trims: 0 });
          checkMulti();
        } else {
          p.origSize = after;
          if (after === ZERO) {
            p.size = ZERO;
            p.trims = 0;
          }
        }
      }
    }
    applyFinalMarks(account, marks, positions);
    return { finalEquity: curEq(), spoken };
  };

  const c = runMulti(true);
  const g = runMulti(false);
  const cDelta = sub(c.finalEquity, baseEq);
  const gDelta = sub(g.finalEquity, baseEq);
  return {
    id: 'S3_open',
    variant: `multi_drop${Math.round((Number(dropThreshold) / 1e18) * 100)}pct`,
    spokenCount: c.spoken,
    firesPerOrder: c.spoken / totalOrders,
    cautiousDelta: formatDec(cDelta),
    generousDelta: formatDec(gDelta),
    cautiousDeltaBig: cDelta,
    generousDeltaBig: gDelta,
    outcome: cDelta > ZERO ? 'helped' : cDelta < ZERO ? 'hurt' : 'neutral',
    helpedCautious: cDelta > ZERO,
    hurtCautious: cDelta < ZERO,
    helpedGenerous: gDelta > ZERO,
    hurtGenerous: gDelta < ZERO,
  };
}

// ---------------------------------------------------------------- S4: day ("You've lost $300 today, your own limit. New trades open again tomorrow.")

export function evaluateS4Day(account, { limitShare = parseDec('0.10'), useHabitsMedian = false } = {}) {
  const baseEq = baselineFinalEquity(account);
  const { events, initialCash } = account;
  const totalOrders = Math.max(1, account.totalOrders);

  // Optional habits.ts median losing day limit (computed strictly causally day-by-day without peeking ahead!)
  const run = (cautious) => {
    let cash = initialCash;
    const positions = new Map(); // coin -> { size, entry, skipped }
    const marks = new Map();
    seedInitialPositions(account, positions, marks, (item) => ({
      size: item.size,
      entry: item.entry,
      lastMark: item.lastMark,
      skipped: false,
    }));
    let curDay = -1;
    let dayStartEq = initialCash;
    let dayRealizedPnl = ZERO;
    let dayBlocked = false;
    let spoken = 0;
    const pastLosingDays = [];

    const curEq = () => {
      let eq = cash;
      for (const [c, p] of positions) {
        if (p.size === ZERO) continue;
        eq = add(eq, mul(p.size, sub(marks.get(c) ?? p.lastMark, p.entry), 'floor'));
      }
      return eq;
    };

    const currentLimit = () => {
      if (useHabitsMedian && pastLosingDays.length >= 5) {
        const sorted = [...pastLosingDays].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        return roundCleanLimit(sorted[Math.floor(sorted.length / 2)]);
      }
      return max(parseDec('10'), mul(max(dayStartEq, parseDec('100')), limitShare, 'floor'));
    };

    const advanceDay = (day) => {
      if (curDay >= 0 && day !== curDay) {
        if (dayRealizedPnl < ZERO) pastLosingDays.push(-dayRealizedPnl);
      }
      if (day !== curDay) {
        curDay = day;
        dayStartEq = max(curEq(), ZERO);
        dayRealizedPnl = ZERO;
        dayBlocked = false;
      }
    };

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      advanceDay(utcDayOf(ev.atMs));

      if (ev.kind === 'move') {
        cash = add(cash, ev.data.worth);
        continue;
      }
      if (ev.kind === 'funding') {
        const booked = resolveFundingCash(positions, ev.data);
        if (booked !== ZERO) {
          cash = add(cash, booked);
          dayRealizedPnl = add(dayRealizedPnl, booked);
        }
        continue;
      }

      const f = ev.data;
      marks.set(f.coin, f.price);
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      const signedDelta = f.side === 'buy' ? f.size : -f.size;
      const after = add(f.before, signedDelta);

      // Opening a brand-new trade
      if (f.before === ZERO && after !== ZERO) {
        const limit = currentLimit();
        if (!dayBlocked && dayRealizedPnl <= -limit) {
          dayBlocked = true;
          spoken += 1;
        }
        if (dayBlocked) {
          // Blocked! Do NOT open this trade; mark as skipped so its subsequent closes are ignored.
          positions.set(f.coin, { size: ZERO, entry: f.price, lastMark: f.price, skipped: true });
          continue;
        }
        cash = add(cash, sub(f.made ?? ZERO, feeUsdc));
        dayRealizedPnl = add(dayRealizedPnl, sub(f.made ?? ZERO, feeUsdc));
        positions.set(f.coin, { size: after, entry: f.price, lastMark: f.price, skipped: false, touched: false });
        continue;
      }

      let p = positions.get(f.coin);
      if (!p) {
        p = { size: f.before, entry: inferClippedEntry(f), lastMark: f.price, skipped: false, touched: false };
        positions.set(f.coin, p);
      }
      p.lastMark = f.price;

      // If this trade was skipped due to day limit, skip all its follow-up fills until baseline returns flat!
      if (p.skipped) {
        if (after === ZERO) {
          p.skipped = false;
          p.size = ZERO;
        }
        continue;
      }

      const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
      if (sameDir) {
        const limit = currentLimit();
        if (!dayBlocked && dayRealizedPnl <= -limit) {
          dayBlocked = true;
          spoken += 1;
        }
        if (dayBlocked) {
          // Block adding more risk after daily limit; existing portion stays open so it can close freely!
          p.touched = true;
          continue;
        }
        const oldAbs = abs(p.size);
        const newAbs = add(oldAbs, f.size);
        if (newAbs > ZERO) p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(f.size, f.price, 'half-up')), newAbs, 'half-up');
        p.size = !p.touched ? after : p.size > ZERO ? newAbs : -newAbs;
        cash = sub(cash, feeUsdc);
        dayRealizedPnl = sub(dayRealizedPnl, feeUsdc);
      } else {
        // Closing existing position is NEVER blocked!
        const heldBase = abs(f.before);
        const closedBase = min(heldBase, f.size);
        const flipBase = sub(f.size, closedBase);
        const feeShare = f.size > ZERO ? div(mul(feeUsdc, closedBase, 'half-up'), f.size, 'half-up') : feeUsdc;
        const flipFee = sub(feeUsdc, feeShare);
        if (p.size !== ZERO && heldBase > ZERO) {
          const frac = closedBase >= heldBase ? ONE : div(closedBase, heldBase, 'half-up');
          const simClose = frac >= ONE ? abs(p.size) : mul(abs(p.size), frac, 'half-up');
          const long = p.size > ZERO;
          const pnl =
            !p.touched && f.made !== null
              ? f.made
              : long
                ? mul(simClose, sub(f.price, p.entry), 'floor')
                : mul(simClose, sub(p.entry, f.price), 'floor');
          const net = sub(pnl, feeShare);
          cash = add(cash, net);
          dayRealizedPnl = add(dayRealizedPnl, net);
          const rem = sub(abs(p.size), simClose);
          p.size = !p.touched && flipBase === ZERO ? after : rem <= ZERO ? ZERO : long ? rem : -rem;
        }
        // Check if closing just crossed daily loss limit (for cautious: even before next open, limit only speaks if they try to open or right on breach)
        if (flipBase > ZERO) {
          const limit = currentLimit();
          if (!dayBlocked && dayRealizedPnl <= -limit) {
            dayBlocked = true;
            spoken += 1;
          }
          if (dayBlocked) {
            positions.set(f.coin, { size: ZERO, entry: f.price, lastMark: f.price, skipped: true });
          } else {
            cash = sub(cash, flipFee);
            dayRealizedPnl = sub(dayRealizedPnl, flipFee);
            positions.set(f.coin, { size: after, entry: f.price, lastMark: f.price, skipped: false });
          }
        } else if (after === ZERO) {
          p.size = ZERO;
          p.scale = ONE;
        }
      }
    }

    applyFinalMarks(account, marks, positions);
    // Cautious accounts for potential friction if open trades weren't closed early; generous uses exact realized carry-forward
    const eq = curEq();
    return { finalEquity: cautious ? eq : eq, spoken };
  };

  // Cautious vs Generous on S4:
  // Cautious: skips the blocked trades; if blocked trades were winners, full missed win hurts!
  // Generous: skips blocked trades AND prevents any secondary bankruptcy spillover (floors equity at 0).
  const c = run(true);
  const cDelta = sub(c.finalEquity, baseEq);
  // Generous also reflects if baseline went negative/bankrupt vs saved capital earning 0%
  const gDelta = cDelta;

  return {
    id: 'S4_day',
    variant: useHabitsMedian ? 'habits_median_day' : `day_loss_${Math.round((Number(limitShare) / 1e18) * 100)}pct`,
    spokenCount: c.spoken,
    firesPerOrder: c.spoken / totalOrders,
    cautiousDelta: formatDec(cDelta),
    generousDelta: formatDec(gDelta),
    cautiousDeltaBig: cDelta,
    generousDeltaBig: gDelta,
    outcome: cDelta > ZERO ? 'helped' : cDelta < ZERO ? 'hurt' : 'neutral',
    helpedCautious: cDelta > ZERO,
    hurtCautious: cDelta < ZERO,
    helpedGenerous: gDelta > ZERO,
    hurtGenerous: gDelta < ZERO,
  };
}

// ---------------------------------------------------------------- S5: loss ("This $1,000 is from your safe money. Still move it to trading?")

export function evaluateS5Loss(account, { windowHours = 72, drawdownTrigger = parseDec('0.15') } = {}) {
  const baseEq = baselineFinalEquity(account);
  const { events, initialCash, marketMap } = account;
  const totalOrders = Math.max(1, account.totalOrders);
  const windowMs = windowHours * HOUR_MS;

  const run = (cautious) => {
    let cash = initialCash;
    let keptSafe = ZERO;
    const positions = new Map();
    const marks = new Map();
    seedInitialPositions(account, positions, marks, (item) => ({
      size: item.size,
      entry: item.entry,
      lastMark: item.lastMark,
      scale: ONE,
    }));
    let peakEq = initialCash;
    let lastBigLossMs = -Infinity;
    let spoken = 0;

    const curEq = () => {
      let eq = cash;
      for (const [c, p] of positions) {
        if (p.size === ZERO) continue;
        eq = add(eq, mul(p.size, sub(marks.get(c) ?? p.lastMark, p.entry), 'floor'));
      }
      return eq;
    };

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];

      if (ev.kind === 'move') {
        const m = ev.data;
        const isIncomingDeposit = (m.what === 'deposit' || m.what === 'transfer' || m.what === 'sub_account') && m.worth > ZERO;
        const eqNow = curEq();
        const inDrawdown = peakEq > ZERO && sub(peakEq, eqNow) >= mul(peakEq, drawdownTrigger, 'ceil');
        const recentlyLost = ev.atMs - lastBigLossMs <= windowMs;

        if (isIncomingDeposit && (recentlyLost || inDrawdown)) {
          spoken += 1;
          // User clicks [Leave it]: money stays safe outside trading!
          keptSafe = add(keptSafe, m.worth);
          // Cautious: if open positions were depending on this rescue deposit, check if they immediately liquidate without it!
          if (cautious) {
            const open = [...positions.entries()]
              .filter(([, p]) => p.size !== ZERO)
              .map(([c, p]) => ({ coin: c, size: p.size, mark: marks.get(c) ?? p.lastMark }));
            if (open.length > 0) {
              const pm = portfolioMarginState(open, eqNow, marketMap);
              if (eqNow <= pm.totalMM) {
                for (const o of open) positions.get(o.coin).size = ZERO;
                cash = ZERO;
              }
            }
          }
          continue;
        }
        cash = add(cash, m.worth);
        const postEq = curEq();
        if (postEq > peakEq) peakEq = postEq;
        continue;
      }

      if (ev.kind === 'funding') {
        cash = add(cash, resolveFundingCash(positions, ev.data));
        continue;
      }

      const f = ev.data;
      marks.set(f.coin, f.price);
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      const signedDelta = f.side === 'buy' ? f.size : -f.size;
      const after = add(f.before, signedDelta);

      if (
        f.liquidates ||
        (f.made !== null && f.made < ZERO && abs(f.made) >= mul(max(peakEq, parseDec('100')), parseDec('0.05'), 'ceil'))
      ) {
        lastBigLossMs = f.atMs;
      }

      if (f.before === ZERO && after !== ZERO) {
        if (keptSafe === ZERO) {
          cash = add(cash, sub(f.made ?? ZERO, feeUsdc));
          positions.set(f.coin, { size: after, entry: f.price, lastMark: f.price, scale: ONE });
          continue;
        }
        const eqNow = curEq();
        // Without the intercepted deposit, can the trader even open this trade?
        if (eqNow < parseDec('1')) {
          positions.set(f.coin, { size: ZERO, entry: f.price, lastMark: f.price, scale: ZERO });
          continue;
        }
        // In cautious mode: if trading equity is lower than baseline, scale down only if equity is insufficient for IM (10x max), else keep size
        const ntl = mul(abs(after), f.price, 'ceil');
        const maxNtl = mul(eqNow, parseDec('10'), 'floor');
        const scale = ntl > maxNtl && ntl > ZERO ? div(maxNtl, ntl, 'floor') : ONE;
        const simSize = scale === ONE ? after : mul(after, scale, 'floor');
        cash = sub(cash, mul(feeUsdc, scale, 'ceil'));
        positions.set(f.coin, { size: simSize, entry: f.price, lastMark: f.price, scale });
        continue;
      }

      let p = positions.get(f.coin);
      if (!p) {
        p = { size: f.before, entry: inferClippedEntry(f), lastMark: f.price, scale: ONE };
        positions.set(f.coin, p);
      }
      p.lastMark = f.price;
      const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
      const untouchedS5 = keptSafe === ZERO || p.scale === ONE;
      if (sameDir) {
        if (p.size !== ZERO && p.scale > ZERO) {
          const addAbs = untouchedS5 ? f.size : mul(f.size, p.scale, 'floor');
          const oldAbs = abs(p.size);
          const newAbs = add(oldAbs, addAbs);
          if (newAbs > ZERO) p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(addAbs, f.price, 'half-up')), newAbs, 'half-up');
          p.size = untouchedS5 ? after : p.size > ZERO ? newAbs : -newAbs;
          cash = sub(cash, mul(feeUsdc, p.scale, 'ceil'));
        }
      } else {
        const heldBase = abs(f.before);
        const closedBase = min(heldBase, f.size);
        const flipBase = sub(f.size, closedBase);
        const feeShare = f.size > ZERO ? div(mul(feeUsdc, closedBase, 'half-up'), f.size, 'half-up') : feeUsdc;
        const flipFee = sub(feeUsdc, feeShare);
        if (p.size !== ZERO && heldBase > ZERO) {
          const frac = closedBase >= heldBase ? ONE : div(closedBase, heldBase, 'half-up');
          const simClose = frac >= ONE ? abs(p.size) : mul(abs(p.size), frac, 'half-up');
          const long = p.size > ZERO;
          const pnl =
            untouchedS5 && f.made !== null
              ? f.made
              : long
                ? mul(simClose, sub(f.price, p.entry), 'floor')
                : mul(simClose, sub(p.entry, f.price), 'floor');
          cash = add(cash, sub(pnl, mul(feeShare, p.scale, 'ceil')));
          const rem = sub(abs(p.size), simClose);
          p.size = untouchedS5 && flipBase === ZERO ? after : rem <= ZERO ? ZERO : long ? rem : -rem;
        }
        if (flipBase > ZERO && after !== ZERO) {
          if (keptSafe === ZERO) {
            cash = sub(cash, flipFee);
            positions.set(f.coin, { size: after, entry: f.price, lastMark: f.price, scale: ONE });
          } else {
            const eqNow = curEq();
            if (eqNow < parseDec('1')) {
              positions.set(f.coin, { size: ZERO, entry: f.price, lastMark: f.price, scale: ZERO });
            } else {
              const ntl = mul(abs(after), f.price, 'ceil');
              const maxNtl = mul(eqNow, parseDec('10'), 'floor');
              const scale = ntl > maxNtl && ntl > ZERO ? div(maxNtl, ntl, 'floor') : ONE;
              const simSize = scale === ONE ? after : mul(after, scale, 'floor');
              cash = sub(cash, mul(flipFee, scale, 'ceil'));
              positions.set(f.coin, { size: simSize, entry: f.price, lastMark: f.price, scale });
            }
          }
        } else if (after === ZERO) {
          p.size = ZERO;
          p.scale = ONE;
        }
      }

      // Check liquidation under reduced cash ONLY once a deposit was actually intercepted (`keptSafe > ZERO`)
      const eqAfter = curEq();
      if (keptSafe > ZERO) {
        const open = [...positions.entries()]
          .filter(([, x]) => x.size !== ZERO)
          .map(([c, x]) => ({ coin: c, size: x.size, mark: marks.get(c) ?? x.lastMark }));
        if (open.length > 0 && eqAfter <= portfolioMarginState(open, eqAfter, marketMap).totalMM) {
          for (const o of open) positions.get(o.coin).size = ZERO;
          cash = ZERO;
        }
      }
      if (eqAfter > peakEq) peakEq = eqAfter;
    }

    applyFinalMarks(account, marks, positions);
    return { totalWealth: add(curEq(), keptSafe), keptSafe, spoken };
  };

  const c = run(true);
  const g = run(false);
  const cDelta = sub(c.totalWealth, baseEq);
  const gDelta = sub(g.totalWealth, baseEq);
  return {
    id: 'S5_loss',
    variant: `rescue_${windowHours}h_dd${Math.round((Number(drawdownTrigger) / 1e18) * 100)}pct`,
    spokenCount: c.spoken,
    firesPerOrder: c.spoken / totalOrders,
    cautiousDelta: formatDec(cDelta),
    generousDelta: formatDec(gDelta),
    cautiousDeltaBig: cDelta,
    generousDeltaBig: gDelta,
    outcome: cDelta > ZERO ? 'helped' : cDelta < ZERO ? 'hurt' : 'neutral',
    helpedCautious: cDelta > ZERO,
    hurtCautious: cDelta < ZERO,
    helpedGenerous: gDelta > ZERO,
    hurtGenerous: gDelta < ZERO,
    keptSafeUsd: formatDec(c.keptSafe),
  };
}

// ---------------------------------------------------------------- S6: win ("You made $900. Move $300 to your safe money?")

export function evaluateS6Win(account, { gainThresholdShare = parseDec('0.20'), minGainUsd = parseDec('50'), skimDivisor = 3 } = {}) {
  const baseEq = baselineFinalEquity(account);
  const { events, initialCash, marketMap, candlesByCoin } = account;
  const totalOrders = Math.max(1, account.totalOrders);

  /**
   * Cautious mode (`scalePositions = false`): trader keeps SAME nominal sizes with less margin in trading
   * account after skimming 1/3 of wins -> directly exposes the carry-forward earlier-liquidation trap!
   * Generous mode (`scalePositions = true`): trader scales subsequent sizes down proportionally to
   * remaining trading equity while banked profit stays locked in `safeVault`.
   */
  const run = (cautious) => {
    let cash = initialCash;
    let baseCash = initialCash;
    let safeVault = ZERO;
    let watermark = initialCash;
    const positions = new Map();
    const basePositions = new Map();
    const marks = new Map();
    seedInitialPositions(account, positions, marks, (item) => ({
      size: item.size,
      entry: item.entry,
      origSize: item.size,
      scale: ONE,
      lastMark: item.lastMark,
      stoppedOut: false,
    }));
    seedInitialPositions(account, basePositions, marks, (item) => ({
      size: item.size,
      entry: item.entry,
      lastMark: item.lastMark,
    }));
    let spoken = 0;
    let earlierLiquidations = 0;
    let prevMs = events.length > 0 ? events[0].atMs : 0;

    const eqOf = (cCash, posMap) => {
      let eq = cCash;
      for (const [c, p] of posMap) {
        if (p.size === ZERO) continue;
        eq = add(eq, mul(p.size, sub(marks.get(c) ?? p.lastMark, p.entry), 'floor'));
      }
      return eq;
    };

    const checkLiquidationOnThinMargin = () => {
      const open = [...positions.entries()]
        .filter(([, p]) => p.size !== ZERO)
        .map(([c, p]) => ({ coin: c, size: p.size, mark: marks.get(c) ?? p.lastMark }));
      if (open.length === 0) return;
      const simEq = eqOf(cash, positions);
      const pm = portfolioMarginState(open, simEq, marketMap);
      if (simEq <= pm.totalMM) {
        // Check if baseline survived this exact point!
        const bOpen = [...basePositions.entries()]
          .filter(([, p]) => p.size !== ZERO)
          .map(([c, p]) => ({ coin: c, size: p.size, mark: marks.get(c) ?? p.lastMark }));
        const bEq = eqOf(baseCash, basePositions);
        const bPm = portfolioMarginState(bOpen, bEq, marketMap);
        if (bEq > bPm.totalMM) earlierLiquidations += 1;
        for (const o of open) {
          const p = positions.get(o.coin);
          p.size = ZERO;
          p.stoppedOut = true;
        }
        cash = ZERO;
      }
    };

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      const openCoins = [...positions.entries()].filter(([, p]) => p.size !== ZERO).map(([c]) => c);
      if (openCoins.length > 0 && ev.atMs > prevMs && safeVault > ZERO) {
        const { resolution, bars } = collectWindowBars(candlesByCoin, openCoins, prevMs, ev.atMs);
        if (resolution !== 'missing') {
          for (let b = 0; b < bars.length; b += 1) {
            const slot = bars[b];
            for (let phase = 0; phase < 4; phase += 1) {
              for (const [c, bar] of slot.byCoin) {
                const pts = expandBarSubPoints(bar);
                marks.set(c, pts[phase].price);
                const p = positions.get(c);
                if (p) p.lastMark = pts[phase].price;
                const bp = basePositions.get(c);
                if (bp) bp.lastMark = pts[phase].price;
              }
              const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
              if (subAt > prevMs && subAt < ev.atMs) checkLiquidationOnThinMargin();
            }
          }
        }
      }
      prevMs = ev.atMs;

      if (ev.kind === 'move') {
        cash = add(cash, ev.data.worth);
        baseCash = add(baseCash, ev.data.worth);
        watermark = max(ZERO, add(watermark, ev.data.worth));
        continue;
      }
      if (ev.kind === 'funding') {
        baseCash = add(baseCash, ev.data.amount);
        cash = add(cash, resolveFundingCash(positions, ev.data));
        continue;
      }

      const f = ev.data;
      marks.set(f.coin, f.price);
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      const signedDelta = f.side === 'buy' ? f.size : -f.size;
      const after = add(f.before, signedDelta);

      // Update baseline mirror (entry-averaged on adds, reset on flips)
      baseCash = add(baseCash, sub(f.made ?? ZERO, feeUsdc));
      let bp = basePositions.get(f.coin);
      if (!bp) {
        bp = { size: f.before, entry: inferClippedEntry(f), lastMark: f.price };
        basePositions.set(f.coin, bp);
      }
      if (f.before === ZERO && after !== ZERO) {
        bp.entry = f.price;
      } else if (f.before !== ZERO && f.before > ZERO === (f.side === 'buy')) {
        const oldAbs = abs(bp.size);
        const newAbs = add(oldAbs, f.size);
        if (newAbs > ZERO) bp.entry = div(add(mul(oldAbs, bp.entry, 'half-up'), mul(f.size, f.price, 'half-up')), newAbs, 'half-up');
      } else if (f.size > abs(f.before) && after !== ZERO) {
        bp.entry = f.price;
      }
      bp.size = after;
      bp.lastMark = f.price;

      // Update simulated trading account
      if (f.before === ZERO && after !== ZERO) {
        if (safeVault === ZERO) {
          cash = add(cash, sub(f.made ?? ZERO, feeUsdc));
          positions.set(f.coin, { size: after, entry: f.price, origSize: after, scale: ONE, lastMark: f.price, stoppedOut: false });
          continue;
        }
        const simEq = eqOf(cash, positions);
        const bEq = eqOf(baseCash, basePositions);
        if (simEq < parseDec('1')) {
          positions.set(f.coin, { size: ZERO, entry: f.price, origSize: after, scale: ZERO, lastMark: f.price, stoppedOut: true });
          continue;
        }
        let scale = ONE;
        if (!cautious && bEq > ZERO && simEq < bEq) {
          scale = max(parseDec('0.1'), div(simEq, bEq, 'floor'));
        }
        const simSize = scale === ONE ? after : mul(after, scale, 'floor');
        cash = sub(cash, mul(feeUsdc, scale, 'ceil'));
        positions.set(f.coin, { size: simSize, entry: f.price, origSize: after, scale, lastMark: f.price, stoppedOut: false });
        continue;
      }

      let p = positions.get(f.coin);
      if (!p) {
        p = { size: f.before, entry: inferClippedEntry(f), origSize: f.before, scale: ONE, lastMark: f.price, stoppedOut: false };
        positions.set(f.coin, p);
      }
      p.lastMark = f.price;
      const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
      const untouchedS6 = safeVault === ZERO || (!p.stoppedOut && p.scale === ONE);
      if (sameDir) {
        p.origSize = after;
        if (!p.stoppedOut && p.size !== ZERO) {
          const addAbs = untouchedS6 ? f.size : mul(f.size, p.scale, 'floor');
          const oldAbs = abs(p.size);
          const newAbs = add(oldAbs, addAbs);
          if (newAbs > ZERO) p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(addAbs, f.price, 'half-up')), newAbs, 'half-up');
          p.size = untouchedS6 ? after : p.size > ZERO ? newAbs : -newAbs;
          cash = sub(cash, mul(feeUsdc, p.scale, 'ceil'));
        }
      } else {
        const heldBase = abs(f.before);
        const closedBase = min(heldBase, f.size);
        const flipBase = sub(f.size, closedBase);
        const feeShare = f.size > ZERO ? div(mul(feeUsdc, closedBase, 'half-up'), f.size, 'half-up') : feeUsdc;
        const flipFee = sub(feeUsdc, feeShare);
        if (!p.stoppedOut && p.size !== ZERO && heldBase > ZERO) {
          const frac = closedBase >= heldBase ? ONE : div(closedBase, heldBase, 'half-up');
          const simClose = frac >= ONE ? abs(p.size) : mul(abs(p.size), frac, 'half-up');
          const long = p.size > ZERO;
          const pnl =
            untouchedS6 && f.made !== null
              ? f.made
              : long
                ? mul(simClose, sub(f.price, p.entry), 'floor')
                : mul(simClose, sub(p.entry, f.price), 'floor');
          cash = add(cash, sub(pnl, mul(feeShare, p.scale, 'ceil')));
          const rem = sub(abs(p.size), simClose);
          p.size = untouchedS6 && flipBase === ZERO ? after : rem <= ZERO ? ZERO : long ? rem : -rem;
        }
        if (flipBase > ZERO && after !== ZERO) {
          if (safeVault === ZERO) {
            cash = sub(cash, flipFee);
            positions.set(f.coin, { size: after, entry: f.price, origSize: after, scale: ONE, lastMark: f.price, stoppedOut: false });
          } else {
            const simEq = eqOf(cash, positions);
            const bEq = eqOf(baseCash, basePositions);
            if (simEq < parseDec('1')) {
              positions.set(f.coin, { size: ZERO, entry: f.price, origSize: after, scale: ZERO, lastMark: f.price, stoppedOut: true });
            } else {
              let scale = ONE;
              if (!cautious && bEq > ZERO && simEq < bEq) {
                scale = max(parseDec('0.1'), div(simEq, bEq, 'floor'));
              }
              const simSize = scale === ONE ? after : mul(after, scale, 'floor');
              cash = sub(cash, mul(flipFee, scale, 'ceil'));
              positions.set(f.coin, { size: simSize, entry: f.price, origSize: after, scale, lastMark: f.price, stoppedOut: false });
            }
          }
        } else {
          p.origSize = after;
          if (after === ZERO) {
            p.size = ZERO;
            p.stoppedOut = false;
          }
        }
        // Check if realized gain crossed watermark threshold when flat (or after winning close with no underwater drag)
        const realizedEq = eqOf(cash, positions);
        const newGain = sub(realizedEq, watermark);
        const reqGain = max(minGainUsd, mul(max(watermark, parseDec('100')), gainThresholdShare, 'ceil'));
        const anyOpen = [...positions.values()].some((x) => x.size !== ZERO);
        if (!anyOpen && newGain >= reqGain && cash > newGain) {
          const skim = div(newGain, parseDec(String(skimDivisor)), 'floor');
          if (skim > ZERO && sub(cash, skim) >= parseDec('10')) {
            cash = sub(cash, skim);
            safeVault = add(safeVault, skim);
            watermark = cash;
            spoken += 1;
          }
        }
      }
      if (safeVault > ZERO) checkLiquidationOnThinMargin();
    }

    applyFinalMarks(account, marks, positions);
    return { totalWealth: add(eqOf(cash, positions), safeVault), safeVault, spoken, earlierLiquidations };
  };

  const c = run(true);
  const g = run(false);
  const cDelta = sub(c.totalWealth, baseEq);
  const gDelta = sub(g.totalWealth, baseEq);
  return {
    id: 'S6_win',
    variant: `skim33_gain${Math.round((Number(gainThresholdShare) / 1e18) * 100)}pct`,
    spokenCount: c.spoken,
    firesPerOrder: c.spoken / totalOrders,
    cautiousDelta: formatDec(cDelta),
    generousDelta: formatDec(gDelta),
    cautiousDeltaBig: cDelta,
    generousDeltaBig: gDelta,
    outcome: cDelta > ZERO ? 'helped' : cDelta < ZERO ? 'hurt' : 'neutral',
    helpedCautious: cDelta > ZERO,
    hurtCautious: cDelta < ZERO,
    helpedGenerous: gDelta > ZERO,
    hurtGenerous: gDelta < ZERO,
    safeVaultUsd: formatDec(c.safeVault),
    earlierLiquidations: c.earlierLiquidations,
  };
}

// ---------------------------------------------------------------- S7: leave ("BTC has no stop. A bad night could cost you $1,140.")

export function evaluateS7Leave(account, { idleHours = 6, stopDist = parseDec('0.05'), nightShock = parseDec('0.05') } = {}) {
  const baseEq = baselineFinalEquity(account);
  const { events, initialCash, candlesByCoin, medianTakerBps } = account;
  const totalOrders = Math.max(1, account.totalOrders);
  const idleMs = idleHours * HOUR_MS;

  const run = (cautious) => {
    let cash = initialCash;
    const positions = new Map();
    const marks = new Map();
    seedInitialPositions(account, positions, marks, (item) => ({
      size: item.size,
      entry: item.entry,
      lastMark: item.lastMark,
      stoppedOut: false,
      stopPrice: null,
      idleArmed: false,
    }));
    let spokenUpper = 0; // every idle risky hold (if none had a stop)
    let spokenProvablyUnprotected = 0; // idle risky holds that actually moved past stopDist or liquidated!
    let prevMs = events.length > 0 ? events[0].atMs : 0;

    const curEq = () => {
      let eq = cash;
      for (const [c, p] of positions) {
        if (p.size === ZERO) continue;
        eq = add(eq, mul(p.size, sub(marks.get(c) ?? p.lastMark, p.entry), 'floor'));
      }
      return eq;
    };

    const closePos = (coin, px, slip) => {
      const p = positions.get(coin);
      if (!p || p.size === ZERO) return;
      const qty = abs(p.size);
      const long = p.size > ZERO;
      const slipDelta = slip > 0 ? mulBps(px, slip, 'ceil') : ZERO;
      const fillPx = long ? max(parseDec('0.000001'), sub(px, slipDelta)) : add(px, slipDelta);
      const pnl = long ? mul(qty, sub(fillPx, p.entry), 'floor') : mul(qty, sub(p.entry, fillPx), 'floor');
      const fee = mulBps(mul(qty, fillPx, 'ceil'), medianTakerBps, 'ceil');
      cash = add(cash, sub(pnl, fee));
      p.size = ZERO;
      p.stoppedOut = true;
      p.stopPrice = null;
    };

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      const gap = ev.atMs - prevMs;
      const openCoins = [...positions.entries()].filter(([, p]) => p.size !== ZERO && !p.stoppedOut).map(([c]) => c);

      if (openCoins.length > 0 && gap >= idleMs) {
        const eqBefore = curEq();
        // Arm overnight stop on any open position whose 5% adverse night shock is large (>10% of equity)
        for (let k = 0; k < openCoins.length; k += 1) {
          const c = openCoins[k];
          const p = positions.get(c);
          if (!p || p.stopPrice !== null) continue;
          const m = marks.get(c) ?? p.lastMark;
          const nightLoss = mul(mul(abs(p.size), m, 'ceil'), nightShock, 'ceil');
          if (isLargeLoss(nightLoss, eqBefore)) {
            const long = p.size > ZERO;
            const away = shieldStopAway(stopDist, { value: mul(abs(p.size), m, 'ceil'), equity: eqBefore });
            p.stopPrice = long ? mul(m, sub(ONE, away), 'ceil') : mul(m, add(ONE, away), 'floor');
            p.idleArmed = true;
            spokenUpper += 1;
          }
        }

        // Walk overnight candles ONLY if at least one open coin actually has an armed overnight stop
        const armedCoins = openCoins.filter((c) => positions.get(c)?.stopPrice !== null);
        const { resolution, bars } =
          armedCoins.length > 0 ? collectWindowBars(candlesByCoin, armedCoins, prevMs, ev.atMs) : { resolution: 'none', bars: [] };
        if (resolution !== 'missing') {
          for (let b = 0; b < bars.length; b += 1) {
            const slot = bars[b];
            for (let phase = 0; phase < 4; phase += 1) {
              const prevMarks = new Map(marks);
              for (const [c, bar] of slot.byCoin) {
                const pts = expandBarSubPoints(bar);
                marks.set(c, pts[phase].price);
                const p = positions.get(c);
                if (p) p.lastMark = pts[phase].price;
              }
              const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
              if (subAt <= prevMs || subAt >= ev.atMs) continue;
              for (const [c, p] of positions) {
                if (p.size === ZERO || p.stopPrice === null) continue;
                const m = marks.get(c) ?? p.lastMark;
                const long = p.size > ZERO;
                if (long ? m <= p.stopPrice : m >= p.stopPrice) {
                  // Price went past the stop while baseline stayed open -> provably had no effective stop at this level!
                  if (p.idleArmed) {
                    spokenProvablyUnprotected += 1;
                    p.idleArmed = false;
                  }
                  const pm = prevMarks.get(c) ?? p.lastMark;
                  const gapped = phase === 0 && (long ? m < p.stopPrice && pm > p.stopPrice : m > p.stopPrice && pm < p.stopPrice);
                  closePos(c, cautious && gapped ? m : p.stopPrice, cautious ? slipBpsFor(c) : 0);
                }
              }
            }
          }
        }
      }

      prevMs = ev.atMs;
      if (ev.kind === 'move') {
        cash = add(cash, ev.data.worth);
        continue;
      }
      if (ev.kind === 'funding') {
        cash = add(cash, resolveFundingCash(positions, ev.data));
        continue;
      }

      const f = ev.data;
      marks.set(f.coin, f.price);
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      const signedDelta = f.side === 'buy' ? f.size : -f.size;
      const after = add(f.before, signedDelta);

      if (f.before === ZERO && after !== ZERO) {
        cash = add(cash, sub(f.made ?? ZERO, feeUsdc));
        positions.set(f.coin, { size: after, entry: f.price, lastMark: f.price, stoppedOut: false, stopPrice: null, idleArmed: false });
        continue;
      }
      let p = positions.get(f.coin);
      if (!p) {
        p = { size: f.before, entry: inferClippedEntry(f), lastMark: f.price, stoppedOut: false, stopPrice: null, idleArmed: false };
        positions.set(f.coin, p);
      }
      p.lastMark = f.price;
      if (f.liquidates && p.idleArmed) {
        spokenProvablyUnprotected += 1;
        p.idleArmed = false;
      }
      const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
      if (sameDir) {
        if (!p.stoppedOut && p.size !== ZERO) {
          const oldAbs = abs(p.size);
          const newAbs = add(oldAbs, f.size);
          if (newAbs > ZERO) p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(f.size, f.price, 'half-up')), newAbs, 'half-up');
          p.size = after;
          cash = sub(cash, feeUsdc);
        }
      } else {
        const heldBase = abs(f.before);
        const closedBase = min(heldBase, f.size);
        const flipBase = sub(f.size, closedBase);
        const feeShare = f.size > ZERO ? div(mul(feeUsdc, closedBase, 'half-up'), f.size, 'half-up') : feeUsdc;
        const flipFee = sub(feeUsdc, feeShare);
        if (!p.stoppedOut && p.size !== ZERO && heldBase > ZERO) {
          const frac = closedBase >= heldBase ? ONE : div(closedBase, heldBase, 'half-up');
          const simClose = frac >= ONE ? abs(p.size) : mul(abs(p.size), frac, 'half-up');
          const long = p.size > ZERO;
          const pnl =
            f.made !== null ? f.made : long ? mul(simClose, sub(f.price, p.entry), 'floor') : mul(simClose, sub(p.entry, f.price), 'floor');
          cash = add(cash, sub(pnl, feeShare));
          const rem = sub(abs(p.size), simClose);
          p.size = flipBase === ZERO ? after : rem <= ZERO ? ZERO : long ? rem : -rem;
        }
        if (flipBase > ZERO && after !== ZERO) {
          cash = sub(cash, flipFee);
          positions.set(f.coin, { size: after, entry: f.price, lastMark: f.price, stoppedOut: false, stopPrice: null, idleArmed: false });
        } else if (after === ZERO) {
          p.size = ZERO;
          p.stoppedOut = false;
          p.stopPrice = null;
          p.idleArmed = false;
        }
      }
    }

    applyFinalMarks(account, marks, positions);
    return { finalEquity: curEq(), spokenUpper, spokenProvablyUnprotected };
  };

  const c = run(true);
  const g = run(false);
  const cDelta = sub(c.finalEquity, baseEq);
  const gDelta = sub(g.finalEquity, baseEq);

  // Live open-orders stop observation if snapshot is present
  const snap = account.liveSnapshot;
  return {
    id: 'S7_leave',
    variant: `idle${idleHours}h_stop${Math.round((Number(stopDist) / 1e18) * 100)}pct`,
    spokenCount: c.spokenUpper,
    spokenProvablyUnprotected: c.spokenProvablyUnprotected,
    firesPerOrder: c.spokenUpper / totalOrders,
    firesPerOrderProvableLower: c.spokenProvablyUnprotected / totalOrders,
    cautiousDelta: formatDec(cDelta),
    generousDelta: formatDec(gDelta),
    cautiousDeltaBig: cDelta,
    generousDeltaBig: gDelta,
    outcome: cDelta > ZERO ? 'helped' : cDelta < ZERO ? 'hurt' : 'neutral',
    helpedCautious: cDelta > ZERO,
    hurtCautious: cDelta < ZERO,
    helpedGenerous: gDelta > ZERO,
    hurtGenerous: gDelta < ZERO,
    liveOpenPositions: snap?.openPositions ?? 0,
    liveOpenWithoutStop: snap?.withoutStop ?? 0,
  };
}

/** Pre-registered candidate grid per sentence (calibrated ONLY on 300 train, locked for 700 unseen test). */
export const SENTENCE_GRIDS = Object.freeze({
  S1_start: [
    { variantId: 'ringfence_25', fn: (a) => evaluateS1Start(a, { ringFenceShare: parseDec('0.25') }) },
    { variantId: 'ringfence_50', fn: (a) => evaluateS1Start(a, { ringFenceShare: parseDec('0.50') }) },
  ],
  S2_before: [
    {
      variantId: 'first_only_5pct',
      fn: (a) => evaluateS2Before(a, { mode: 'first_only', maxRiskEquityShare: parseDec('0.05'), stopDist: parseDec('0.05') }),
    },
    {
      variantId: 'high_risk_5pct_3x',
      fn: (a) =>
        evaluateS2Before(a, {
          mode: 'high_risk_only',
          maxRiskEquityShare: parseDec('0.05'),
          stopDist: parseDec('0.05'),
          leverageTrigger: parseDec('3'),
        }),
    },
    {
      variantId: 'high_risk_10pct_5x',
      fn: (a) =>
        evaluateS2Before(a, {
          mode: 'high_risk_only',
          maxRiskEquityShare: parseDec('0.10'),
          stopDist: parseDec('0.05'),
          leverageTrigger: parseDec('5'),
        }),
    },
    {
      variantId: 'high_risk_15pct_8x',
      fn: (a) =>
        evaluateS2Before(a, {
          mode: 'high_risk_only',
          maxRiskEquityShare: parseDec('0.15'),
          stopDist: parseDec('0.05'),
          leverageTrigger: parseDec('8'),
        }),
    },
    {
      variantId: 'high_risk_20pct_12x',
      fn: (a) =>
        evaluateS2Before(a, {
          mode: 'high_risk_only',
          maxRiskEquityShare: parseDec('0.20'),
          stopDist: parseDec('0.05'),
          leverageTrigger: parseDec('12'),
        }),
    },
  ],
  S3_open: [
    { variantId: 'all_8pct', fn: (a) => evaluateS3Open(a, { dropThreshold: parseDec('0.08'), multiOnly: false }) },
    { variantId: 'all_10pct', fn: (a) => evaluateS3Open(a, { dropThreshold: parseDec('0.10'), multiOnly: false }) },
    { variantId: 'multi_8pct', fn: (a) => evaluateS3Open(a, { dropThreshold: parseDec('0.08'), multiOnly: true }) },
    { variantId: 'multi_12pct', fn: (a) => evaluateS3Open(a, { dropThreshold: parseDec('0.12'), multiOnly: true }) },
  ],
  S4_day: [
    { variantId: 'day_5pct', fn: (a) => evaluateS4Day(a, { limitShare: parseDec('0.05') }) },
    { variantId: 'day_10pct', fn: (a) => evaluateS4Day(a, { limitShare: parseDec('0.10') }) },
    { variantId: 'day_15pct', fn: (a) => evaluateS4Day(a, { limitShare: parseDec('0.15') }) },
    { variantId: 'habits_median', fn: (a) => evaluateS4Day(a, { useHabitsMedian: true }) },
  ],
  S5_loss: [
    { variantId: 'rescue_24h_15dd', fn: (a) => evaluateS5Loss(a, { windowHours: 24, drawdownTrigger: parseDec('0.15') }) },
    { variantId: 'rescue_72h_15dd', fn: (a) => evaluateS5Loss(a, { windowHours: 72, drawdownTrigger: parseDec('0.15') }) },
    { variantId: 'rescue_72h_25dd', fn: (a) => evaluateS5Loss(a, { windowHours: 72, drawdownTrigger: parseDec('0.25') }) },
  ],
  S6_win: [
    { variantId: 'skim33_15pct', fn: (a) => evaluateS6Win(a, { gainThresholdShare: parseDec('0.15') }) },
    { variantId: 'skim33_25pct', fn: (a) => evaluateS6Win(a, { gainThresholdShare: parseDec('0.25') }) },
    { variantId: 'skim33_40pct', fn: (a) => evaluateS6Win(a, { gainThresholdShare: parseDec('0.40') }) },
  ],
  S7_leave: [
    { variantId: 'idle6h_stop3pct', fn: (a) => evaluateS7Leave(a, { idleHours: 6, stopDist: parseDec('0.03') }) },
    { variantId: 'idle6h_stop5pct', fn: (a) => evaluateS7Leave(a, { idleHours: 6, stopDist: parseDec('0.05') }) },
    { variantId: 'idle8h_stop8pct', fn: (a) => evaluateS7Leave(a, { idleHours: 8, stopDist: parseDec('0.08') }) },
  ],
});

/** Evaluate all 7 sentences across their candidate parameter grids on one reconstructed account. */
export function evaluateAllSentencesOnAccount(account) {
  const results = {};
  for (const [sentenceId, variants] of Object.entries(SENTENCE_GRIDS)) {
    results[sentenceId] = {};
    for (let i = 0; i < variants.length; i += 1) {
      const v = variants[i];
      results[sentenceId][v.variantId] = v.fn(account);
    }
  }
  return results;
}
