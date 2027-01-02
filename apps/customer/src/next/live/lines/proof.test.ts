import { describe, expect, it } from 'vitest';
import { cmp, isDec, sign } from '../../base/dec.ts';
import type { Danger, Dec, Market, Position } from '../../plug.ts';
import type { Rules } from '../../plug/rest.ts';
import {
  EMPTY_NOTICE_MEMORY,
  EMPTY_SILENCE,
  SILENCE_AFTER,
  URGENCY_ORDER,
  compareLines,
  day,
  deskSlotOf,
  isDayLimitOffer,
  isSilenced,
  isUrgentNotice,
  isValidLine,
  leave,
  lineId,
  pick,
  planUrgentNotice,
  urgencyOf,
  type Facts,
  type Line,
  type Silence,
  type Speaker,
  type Urgency,
} from './index.ts';

/** Deterministic Mulberry32 PRNG — reproducible across every run and machine, zero `Math.random()`. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MARKETS: readonly Market[] = [
  {
    id: 'BTC-PERP',
    base: 'BTC',
    quote: 'USDC',
    name: 'Bitcoin',
    kind: 'perp',
    group: 'crypto',
    open: true,
    closed: null,
    maxLeverage: 40,
    sizeStep: '0.001',
    priceStep: () => '1',
    minValue: '10',
  },
  {
    id: 'ETH-PERP',
    base: 'ETH',
    quote: 'USDC',
    name: 'Ethereum',
    kind: 'perp',
    group: 'crypto',
    open: true,
    closed: null,
    maxLeverage: 25,
    sizeStep: '0.01',
    priceStep: () => '0.1',
    minValue: '10',
  },
  {
    id: 'SOL-PERP',
    base: 'SOL',
    quote: 'USDC',
    name: 'Solana',
    kind: 'perp',
    group: 'crypto',
    open: true,
    closed: null,
    maxLeverage: 20,
    sizeStep: '0.1',
    priceStep: () => '0.01',
    minValue: '10',
  },
];

const URGENCY_RANK: Readonly<Record<Urgency, number>> = {
  forced: 0,
  unprotected: 1,
  'day-limit': 2,
  'safe-money': 3,
  win: 4,
  told: 5,
};

const BASE_TIME = Date.UTC(2026, 11, 26, 0, 0, 0);

function randomDec(rng: () => number, minWhole: number, maxWhole: number): Dec {
  const whole = minWhole + Math.floor(rng() * (maxWhole - minWhole + 1));
  const cents = Math.floor(rng() * 100);
  return cents === 0 ? String(whole) : `${whole}.${String(cents).padStart(2, '0')}`;
}

function makeCalmSituation(rng: () => number, index: number): { facts: Facts; silence: Silence } {
  // Spread across every hour of the day (00:00..23:59) so time of day never breaks calm silence.
  const now = BASE_TIME + Math.floor(rng() * 86_400_000);
  const tomorrow = (Math.floor(now / 86_400_000) + 1) * 86_400_000;
  const equity = randomDec(rng, 1000, 100_000);
  const watching = index % 5 === 0;
  const hasCoveredPositions = index % 3 !== 0;

  const positions: Position[] = [];
  if (hasCoveredPositions) {
    const count = 1 + Math.floor(rng() * 3);
    for (let i = 0; i < count; i += 1) {
      const m = MARKETS[i % MARKETS.length]!;
      const mark = m.id === 'BTC-PERP' ? '90000' : m.id === 'ETH-PERP' ? '3000' : '150';
      const stopTrigger = m.id === 'BTC-PERP' ? '88000' : m.id === 'ETH-PERP' ? '2900' : '145';
      const liq = m.id === 'BTC-PERP' ? '82000' : m.id === 'ETH-PERP' ? '2600' : '125';
      positions.push({
        market: m.id,
        side: 'long',
        size: '1',
        entry: mark,
        mark,
        value: mark,
        profit: '0',
        share: '0',
        margin: '1000',
        leverage: '5',
        marginMode: 'cross',
        liquidation: liq,
        room: '0.15',
        // Watching accounts even with missing stops stay completely silent.
        stop: watching ? null : { orderId: `s-${i}`, trigger: stopTrigger, result: '-100', open: '-100' },
        target: null,
        guardsRead: 'known',
        paid: null,
        openedAt: now - 3_600_000,
      });
    }
  }

  const hasLimit = rng() < 0.5;
  const limitMost = randomDec(rng, 200, 2000);
  // Calm day: 0 loss or tiny normal loss (<1% of equity and strictly below any limit).
  const lostToday = hasLimit ? '10' : '0';
  const rules: Rules = {
    dayLoss: { now: hasLimit ? { most: limitMost, hard: true } : null, coming: null },
    pause: { now: null, coming: null },
    count: { now: null, coming: null },
    done: null,
    today: { lost: lostToday, trades: null, until: tomorrow },
    met: null,
  };

  return {
    facts: {
      now,
      mode: watching ? 'watching' : 'test',
      account: {
        is: 'known',
        at: now,
        value: { equity, free: equity, withdrawable: equity, marginUsed: '0', openProfit: '0' },
      },
      positions: { is: 'known', at: now, value: positions },
      orders: { is: 'known', at: now, value: [] },
      markets: { is: 'known', at: now, value: MARKETS },
      quotes: { is: 'known', at: now, value: {} },
      dangers: { is: 'known', at: now, value: [] },
      rules: { is: 'known', at: now, value: rules },
      leaving: {
        is: 'known',
        at: now,
        value: {
          words: 'All stops stand at the exchange.',
          stays: { stops: positions.length, targets: 0, orders: 0 },
          ends: 0,
          bare: [],
          fix: null,
          walk: { is: 'go', words: 'You can go', line: 'All positions have stops.', fix: null },
        },
      },
    },
    silence: EMPTY_SILENCE,
  };
}

function makeConflictSituation(
  rng: () => number,
  index: number,
): {
  facts: Facts;
  speakers: readonly Speaker[];
  silence: Silence;
} {
  const now = BASE_TIME + Math.floor(rng() * 86_400_000);
  const tomorrow = (Math.floor(now / 86_400_000) + 1) * 86_400_000;
  const equity = randomDec(rng, 2000, 50_000);

  // Build real unprotected positions + dangers for `leave`.
  const positions: Position[] = [];
  const dangers: Danger[] = [];
  const includeBare = rng() < 0.7;
  if (includeBare) {
    const count = 1 + Math.floor(rng() * 3);
    for (let i = 0; i < count; i += 1) {
      const m = MARKETS[i % MARKETS.length]!;
      const mark = m.id === 'BTC-PERP' ? '90000' : m.id === 'ETH-PERP' ? '3000' : '150';
      const liq = m.id === 'BTC-PERP' ? '85000' : m.id === 'ETH-PERP' ? '2800' : '138';
      const cost = randomDec(rng, 50, 8000);
      const stopPx = m.id === 'BTC-PERP' ? '87500' : m.id === 'ETH-PERP' ? '2910' : '145.50';
      positions.push({
        market: m.id,
        side: 'long',
        size: m.id === 'BTC-PERP' ? '0.2' : m.id === 'ETH-PERP' ? '4' : '80',
        entry: mark,
        mark,
        value: randomDec(rng, 1000, 20_000),
        profit: '-100',
        share: '-0.05',
        margin: '1500',
        leverage: '10',
        marginMode: 'cross',
        liquidation: liq,
        room: '0.06',
        stop: null,
        target: null,
        guardsRead: 'known',
        paid: null,
        openedAt: now - 1_800_000,
      });
      dangers.push({
        kind: 'no stop',
        market: m.id,
        words: `${m.base} has no stop.`,
        cost,
        fix: { do: 'protect', market: m.id, stop: stopPx, target: 'keep' },
      });
    }
  }

  // Build real day-limit reached OR bad-day offer for `day`.
  const limitSet = rng() < 0.6;
  const limitMost = randomDec(rng, 100, 1000);
  const lostToday = limitSet ? (rng() < 0.7 ? limitMost : randomDec(rng, 10, 50)) : randomDec(rng, 500, 3000);
  const reached = limitSet && cmp(lostToday, limitMost) >= 0;
  const rules: Rules = {
    dayLoss: { now: limitSet ? { most: limitMost, hard: true } : null, coming: null },
    pause: { now: null, coming: null },
    count: { now: null, coming: null },
    done: null,
    today: { lost: lostToday, trades: null, until: tomorrow },
    met: reached ? { rule: 'dayLoss', holds: true, words: 'Limit reached.', until: tomorrow } : null,
  };

  const worstDay =
    rng() < 0.55
      ? {
          'BTC-PERP': { down: `0.${String(8 + Math.floor(rng() * 16)).padStart(2, '0')}`, up: '0.16' },
          'ETH-PERP': { down: `0.${String(10 + Math.floor(rng() * 20)).padStart(2, '0')}`, up: '0.22' },
          'SOL-PERP': { down: `0.${String(12 + Math.floor(rng() * 25)).padStart(2, '0')}`, up: '0.30' },
        }
      : undefined;

  const facts: Facts = {
    now,
    mode: 'test',
    account: {
      is: 'known',
      at: now,
      value: { equity, free: equity, withdrawable: equity, marginUsed: '1500', openProfit: '-100' },
    },
    positions: { is: 'known', at: now, value: positions },
    orders: { is: 'known', at: now, value: [] },
    markets: { is: 'known', at: now, value: MARKETS },
    quotes: { is: 'known', at: now, value: {} },
    dangers: { is: 'known', at: now, value: dangers },
    rules: { is: 'known', at: now, value: rules },
    ...(worstDay ? { worstDay } : {}),
    dayLimitOffered: rng() < 0.2,
  };

  // Synthetic sibling speakers (forced close, before trade, start safe money, loss safe money, win profit lock) + adversarial invalid lines.
  const speakers: Speaker[] = [leave, day];
  const generatedIds: string[] = [];

  if (rng() < 0.35) {
    const stake = randomDec(rng, 200, 15_000);
    const id = lineId('open', `SOL-PERP:${index}`);
    generatedIds.push(id);
    speakers.push(() => ({
      id,
      moment: 'open',
      urgency: 'forced',
      words: `An 8% drop would close your trades ($${stake} at stake). Sell a third of SOL?`,
      button: 'Sell a third',
      press: { do: 'close', market: 'SOL-PERP', share: '0.33', kind: 'market' },
      stake,
      until: null,
      figures: [{ name: 'forced_close_stake', amount: stake, unit: 'USDC' }],
      market: 'SOL-PERP',
    }));
  }

  if (rng() < 0.55) {
    const stake = randomDec(rng, 100, 9000);
    const id = lineId('loss', `safe:${index}`);
    generatedIds.push(id);
    speakers.push(() => ({
      id,
      moment: 'loss',
      urgency: 'safe-money',
      words: `This $${stake} is from your safe money. Still move it to trading?`,
      button: 'Leave it',
      press: { open: 'dismiss' },
      stake,
      until: null,
      figures: [{ name: 'safe_money_move', amount: stake, unit: 'USDC' }],
    }));
  }

  if (rng() < 0.55) {
    const stake = randomDec(rng, 50, 4000);
    const id = lineId('before', `BTC-PERP:${index}`);
    generatedIds.push(id);
    speakers.push(() => ({
      id,
      moment: 'before',
      urgency: 'safe-money',
      words: `This trade puts $${stake} of your safe money at risk.`,
      button: 'Cut size',
      press: { open: 'desk', market: 'BTC-PERP', focus: 'size' },
      stake,
      until: null,
      figures: [{ name: 'safe_shortfall', amount: stake, unit: 'USDC' }],
      market: 'BTC-PERP',
    }));
  }

  if (rng() < 0.5) {
    const stake = randomDec(rng, 100, 6000);
    const id = lineId('start', `safe:${index}`);
    generatedIds.push(id);
    speakers.push(() => ({
      id,
      moment: 'start',
      urgency: 'safe-money',
      words: `How much of your $${stake} must stay safe?`,
      button: 'Keep safe',
      press: { open: 'safe-money', amount: stake },
      stake,
      until: null,
      figures: [{ name: 'equity', amount: stake, unit: 'USDC' }],
    }));
  }

  if (rng() < 0.65) {
    const stake = randomDec(rng, 100, 12_000);
    const id = lineId('win', `profit:${index}`);
    generatedIds.push(id);
    speakers.push(() => ({
      id,
      moment: 'win',
      urgency: 'win',
      words: `You made $${stake}. Move a third to your safe money?`,
      button: 'Move profit',
      press: { do: 'move', asset: 'USDC', amount: stake, from: 'trading', to: 'wallet' },
      stake,
      until: null,
      figures: [{ name: 'profit', amount: stake, unit: 'USDC' }],
    }));
  }

  if (rng() < 0.65) {
    const stake = randomDec(rng, 1, 90_000);
    const id = lineId('sold', `stop:${index}`);
    generatedIds.push(id);
    speakers.push(() => ({
      id,
      moment: 'sold',
      words: `Your stop loss sold at $49,000. The price is lower now: 1 BTC is worth $${stake} less.`,
      button: 'OK',
      press: { open: 'dismiss' },
      stake,
      until: null,
      figures: [{ name: 'worth less now', amount: stake, unit: 'USDC' }],
    }));
  }

  // Adversarial malformed candidates that MUST ALWAYS be rejected by the arbitrator:
  if (rng() < 0.4) {
    const kind = Math.floor(rng() * 5);
    speakers.push((): Line => {
      if (kind === 0)
        return {
          id: `bad:zero:${index}`,
          moment: 'open',
          urgency: 'forced',
          words: 'Invented zero-stake forced close',
          button: 'Act',
          press: null,
          stake: '0',
          until: null,
        };
      if (kind === 1)
        return {
          id: `bad:neg:${index}`,
          moment: 'leave',
          words: 'Negative stake',
          button: 'Add a stop',
          press: null,
          stake: '-250',
          until: null,
        };
      if (kind === 2)
        return {
          id: `bad:nan:${index}`,
          moment: 'open',
          urgency: 'forced',
          words: 'Float garbage',
          button: 'Act',
          press: null,
          stake: 'NaN',
          until: null,
        };
      if (kind === 3)
        return {
          id: `bad:expired:${index}`,
          moment: 'open',
          urgency: 'forced',
          words: 'Expired warning',
          button: 'Act',
          press: null,
          stake: '99999',
          until: now - 1,
        };
      return {
        id: `bad:blank:${index}`,
        moment: 'open',
        urgency: 'forced',
        words: '   ',
        button: 'Act',
        press: null,
        stake: '5000',
        until: null,
      };
    });
  }

  // Random silence history (including 3..6 ignores on some IDs, even forced IDs to verify forced is NEVER silenced!).
  const ignored: Record<string, number> = {};
  const allCandidateIds = [...generatedIds, 'leave:BTC-PERP:no-stop', 'leave:ETH-PERP:no-stop', 'day:offer'];
  for (const id of allCandidateIds) {
    if (rng() < 0.25) ignored[id] = 1 + Math.floor(rng() * 5);
  }

  return { facts, speakers, silence: { ignored } };
}

describe('THE NUMBER: 10,000 made-up situations proof', () => {
  it('upholds every invariant across 10,000 situations (2,000 calm + 8,000 multi-speaker conflicts)', () => {
    const TOTAL = 10_000;
    const CALM_COUNT = 2_000;
    const CONFLICT_COUNT = TOTAL - CALM_COUNT;
    const rng = mulberry32(20261226);

    let calmSilent = 0;
    let conflictsEvaluated = 0;
    let winnersPicked = 0;
    let forcedWonDespiteIgnores = 0;
    let doubleSentences = 0;
    let priorityInversions = 0;
    let figurelessLines = 0;
    let unauthorizedPushes = 0;
    let unprovableWording = 0;
    const tierCounts: Record<Urgency, number> = { forced: 0, unprotected: 0, 'day-limit': 0, 'safe-money': 0, win: 0, told: 0 };

    // 1. 2,000 calm (and watched) accounts -> COMPLETE SILENCE.
    for (let i = 0; i < CALM_COUNT; i += 1) {
      const { facts, silence } = makeCalmSituation(rng, i);
      const winner = pick(facts, [leave, day], silence);
      if (winner === null) calmSilent += 1;
      else doubleSentences += 1;
    }

    // 2. 8,000 multi-speaker conflict situations -> single most urgent valid line, true exact figure, safe urgent push.
    for (let i = 0; i < CONFLICT_COUNT; i += 1) {
      const { facts, speakers, silence } = makeConflictSituation(rng, i);
      const rawCandidates: Line[] = [];
      const observingSpeakers: Speaker[] = speakers.map((fn) => (f) => {
        const out = fn(f);
        if (out !== null) rawCandidates.push(out);
        return out;
      });
      const winner = pick(facts, observingSpeakers, silence);
      const eligible = rawCandidates.filter((c) => isValidLine(c, facts.now) && !isSilenced(c, silence, facts.now));
      conflictsEvaluated += 1;

      if (eligible.length === 0) {
        if (winner !== null) doubleSentences += 1;
        continue;
      }

      if (winner === null) {
        priorityInversions += 1;
        continue;
      }
      winnersPicked += 1;

      // Never two sentences: winner routes to strictly one desk slot (`ticket` XOR `positions`).
      const slot = deskSlotOf(winner);
      const slotsActive = Number(slot === 'ticket') + Number(slot === 'positions');
      if (slotsActive !== 1 || winner.words.includes('\n') || !winner.words.trim()) doubleSentences += 1;

      // Never a sentence without a true positive exact decimal figure behind it (unless honestly `unread`).
      if (!isDec(winner.stake) || (winner.unread ? sign(winner.stake) < 0 : sign(winner.stake) <= 0)) figurelessLines += 1;
      if (winner.figures?.some((f) => !isDec(f.amount))) figurelessLines += 1;
      // Never an unprovable "bad night" phrase or an unprotected cost above cross account equity.
      if (/bad night/i.test(winner.words)) unprovableWording += 1;
      if (
        winner.moment === 'leave' &&
        /:(?:no-stop|late-stop|part-stop)$/.test(winner.id) &&
        !winner.unread &&
        facts.account.is === 'known' &&
        cmp(winner.stake, facts.account.value.equity ?? '0') > 0
      ) {
        unprovableWording += 1;
      }

      // Never the less urgent one: winner must beat or tie every eligible candidate across urgency, moment, and exact Dec stake.
      // The optional daily-limit setup offer (`day:offer`) intentionally ranks after active `safe-money` while reached daily limits keep `day-limit` rank.
      const winnerTier = urgencyOf(winner);
      const effectiveRank = (line: Line): number =>
        isDayLimitOffer(line) ? URGENCY_RANK['safe-money'] + 0.5 : URGENCY_RANK[urgencyOf(line)];
      tierCounts[winnerTier] += 1;
      for (const other of eligible) {
        if (effectiveRank(winner) > effectiveRank(other) || compareLines(winner, other) > 0) {
          priorityInversions += 1;
        }
      }

      // Forced close immunity check: if a valid forced candidate had >= 3 ignores, forced STILL won!
      const heavilyIgnoredForced = rawCandidates.some(
        (c) => isValidLine(c, facts.now) && urgencyOf(c) === 'forced' && (silence.ignored[c.id] ?? 0) >= SILENCE_AFTER,
      );
      if (heavilyIgnoredForced) {
        if (winnerTier === 'forced') forcedWonDespiteIgnores += 1;
        else priorityInversions += 1;
      }

      // Off-screen urgent notice invariant: only `forced` / `unprotected` may ever send, at most once.
      const firstNotice = planUrgentNotice(winner, EMPTY_NOTICE_MEMORY, { now: facts.now, allowed: true, hidden: true });
      if (firstNotice.send && !isUrgentNotice(winner)) unauthorizedPushes += 1;
      if (firstNotice.send) {
        const repeatNotice = planUrgentNotice(winner, firstNotice.memory, { now: facts.now + 1000, allowed: true, hidden: true });
        if (repeatNotice.send) unauthorizedPushes += 1;
      }
    }

    expect(CALM_COUNT + conflictsEvaluated).toBe(TOTAL);
    expect(calmSilent).toBe(CALM_COUNT);
    expect(winnersPicked).toBeGreaterThan(7_500);
    expect(forcedWonDespiteIgnores).toBeGreaterThan(200);
    expect(doubleSentences).toBe(0);
    expect(priorityInversions).toBe(0);
    expect(figurelessLines).toBe(0);
    expect(unauthorizedPushes).toBe(0);
    expect(unprovableWording).toBe(0);
    // All six urgency tiers exercised in the 10,000-situation proof.
    for (const tier of URGENCY_ORDER) expect(tierCounts[tier]).toBeGreaterThan(0);
  }, 30_000);
});
