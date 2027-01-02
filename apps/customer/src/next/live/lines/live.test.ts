import { describe, expect, it, vi } from 'vitest';
import type { Account, Danger, Market, Order, Position, Quote } from '../../plug.ts';
import type { Line, WorstDayMove } from '../../plug/lines.ts';
import type { Rules } from '../../plug/rest.ts';
import type { Way } from '../../plug/markets.ts';
import { cell, type Cell } from '../cell.ts';
import { EMPTY_SILENCE, tradeKey, withoutOldTrades } from '../../base/one-line.ts';
import { opensAt } from '../../base/reviews.ts';
import { createLines, type KeptValue } from './live.ts';
import { EMPTY_NOTICE_MEMORY, type NoticeMemory } from './urgent-notice.ts';

const NOW = Date.UTC(2026, 11, 26, 14, 0, 0);
const TOMORROW = Date.UTC(2026, 11, 27, 0, 0, 0);
/** The same moment as the machine's own clock says it. */
const BEGINS = opensAt(TOMORROW, NOW);

function kept<T>(initial: T): KeptValue<T> {
  const c = cell<T>({ is: 'known', value: initial, at: NOW });
  return {
    read: c.read,
    watch: c.watch,
    set(next) {
      c.set({ is: 'known', value: next, at: NOW });
    },
  };
}

function makeDeps(
  over: {
    on?: boolean;
    positions?: readonly Position[];
    dangers?: readonly Danger[];
    rules?: Rules;
    hidden?: boolean;
    permission?: 'granted' | 'denied';
    ways?: readonly Way[];
  } = {},
) {
  const account = cell<Account>({
    is: 'known',
    at: NOW,
    value: { equity: '10000', free: '8000', withdrawable: '8000', marginUsed: '2000', openProfit: '0' },
  });
  const positions = cell<readonly Position[]>({ is: 'known', at: NOW, value: over.positions ?? [] });
  const orders = cell<readonly Order[]>({ is: 'known', at: NOW, value: [] });
  const markets = cell<readonly Market[]>({ is: 'known', at: NOW, value: [] });
  const quotes = cell<Readonly<Record<string, Quote>>>({ is: 'known', at: NOW, value: {} });
  const dangers = cell<readonly Danger[]>({ is: 'known', at: NOW, value: over.dangers ?? [] });
  const rules = cell<Rules>({
    is: 'known',
    at: NOW,
    value: over.rules ?? {
      dayLoss: { now: null, coming: null },
      pause: { now: null, coming: null },
      count: { now: null, coming: null },
      done: null,
      today: { lost: '0', trades: null, until: TOMORROW },
      met: null,
    },
  });
  const noticeWays = cell<readonly Way[]>({
    is: 'known',
    at: NOW,
    value: over.ways ?? [{ id: 'push', state: 'on', words: 'On your devices.' }],
  });
  const deliver = vi.fn(() => true);
  return {
    deliver,
    positions,
    dangers,
    rules,
    deps: {
      mode: () => 'test' as const,
      account,
      positions,
      orders,
      markets,
      quotes,
      dangers,
      rules,
      silence: kept(EMPTY_SILENCE),
      dayOffered: kept(false),
      noticed: kept<NoticeMemory>(EMPTY_NOTICE_MEMORY),
      noticeWays,
      permission: () => over.permission ?? 'granted',
      isHidden: () => over.hidden ?? false,
      deliver,
      on: over.on ?? true,
      now: () => NOW,
    },
  };
}

const BARE_BTC: Position = {
  market: 'BTC-PERP',
  side: 'long',
  size: '0.2',
  entry: '90000',
  mark: '90000',
  value: '18000',
  profit: '0',
  share: '0',
  margin: '1800',
  leverage: '10',
  marginMode: 'cross',
  liquidation: '84300',
  room: '0.0633',
  stop: null,
  target: null,
  guardsRead: 'known',
  paid: null,
  openedAt: NOW - 60_000,
};

describe('createLines live engine', () => {
  it('stays completely off and silent when the switch is off (default)', () => {
    const { deps, deliver } = makeDeps({ on: false, positions: [BARE_BTC], hidden: true });
    const { lines, start } = createLines(deps);
    const stop = start();
    expect(lines.on).toBe(false);
    expect(lines.now.read()).toEqual({ is: 'known', value: null, at: 0 });
    expect(lines.withDraft?.(null)).toBeNull();
    expect(deliver).not.toHaveBeenCalled();
    stop();
  });

  it('picks unprotected over reached day limit, silences non-forced after 3 ignores, and delivers at most one hidden urgent notice', () => {
    const { deps, deliver } = makeDeps({
      on: true,
      positions: [BARE_BTC],
      rules: {
        dayLoss: { now: { most: '300', hard: true }, coming: null },
        pause: { now: null, coming: null },
        count: { now: null, coming: null },
        done: null,
        today: { lost: '300', trades: null, until: TOMORROW },
        met: { rule: 'dayLoss', holds: true, words: 'Limit reached', until: TOMORROW },
      },
      hidden: true,
    });
    const { lines, start } = createLines(deps);
    const stop = start();

    // Unprotected trade beats day-limit.
    const first = lines.now.read();
    expect(first.is).toBe('known');
    if (first.is === 'known') {
      expect(first.value?.moment).toBe('leave');
      expect(first.value?.words).toContain('would close your BTC trade');
    }

    // Delivered exactly once while hidden + permitted.
    expect(deliver).toHaveBeenCalledTimes(1);

    // Ignore 3 times -> leave goes quiet, day-limit takes over cleanly (and day-limit does NOT send an urgent push!).
    const winner = first.is === 'known' ? first.value! : null;
    lines.ignore(winner!);
    lines.ignore(winner!);
    lines.ignore(winner!);
    const afterIgnore = lines.now.read();
    expect(afterIgnore.is).toBe('known');
    if (afterIgnore.is === 'known') {
      expect(afterIgnore.value?.moment).toBe('day');
      expect(afterIgnore.value?.button).toBe('Got it');
      // Dismiss day limit -> calm silence.
      lines.dismiss(afterIgnore.value!);
    }
    const quiet = lines.now.read();
    expect(quiet.is === 'known' ? quiet.value : 'unexpected').toBeNull();
    expect(deliver).toHaveBeenCalledTimes(1);
    stop();
  });

  // Catches: a loss of $2,986 that becomes $3,402 five seconds later for the same trade, on the screen or in what is sent to a phone.
  it.each(['the coin’s year', 'the account', 'the dangers'])('names the loss of a trade without a stop once, with %s read last', (last) => {
    const SOL: Position = {
      ...BARE_BTC,
      market: 'SOL-PERP',
      size: '496.97',
      mark: '60.08',
      value: '29857.96',
      liquidation: '56',
      room: '0.0679',
    };
    const { deps, dangers, deliver } = makeDeps({ positions: [SOL], hidden: true });
    const worstDay = cell<Readonly<Record<string, WorstDayMove>>>({ is: 'known', at: NOW, value: {} });
    const come = {
      'the coin’s year': () => worstDay.set({ is: 'known', at: NOW, value: { 'SOL-PERP': { down: '0.2443', up: '0.2' } } }),
      'the account': () =>
        deps.account.set({
          is: 'known',
          at: NOW,
          value: { equity: '3402', free: '400', withdrawable: '400', marginUsed: '3002', openProfit: '0' },
        }),
      'the dangers': () => dangers.set({ is: 'known', at: NOW, value: [] }),
    };
    deps.account.set({ is: 'loading' });
    dangers.set({ is: 'loading' });
    const { lines, start } = createLines({ ...deps, worstDay });
    const said: string[] = [];
    const hear = () => {
      const now = lines.now.read();
      const words = now.is === 'known' ? now.value?.words : undefined;
      if (words && said.at(-1) !== words) said.push(words);
    };
    const offs = [lines.now.watch(hear), start()];
    for (const [one, comes] of Object.entries(come)) if (one !== last) comes();
    hear();
    come[last as keyof typeof come]();
    hear();
    expect(said).toEqual(['SOL’s worst day this year would close your trade, costing up to $3,402.']);
    expect(deliver.mock.calls.flat()).toEqual([expect.objectContaining({ body: expect.stringContaining('$3,402') })]);

    // A year that can't be read is an answer too, and then it names the 10% it counts with.
    worstDay.set({ is: 'known', at: NOW, value: { 'SOL-PERP': { down: null, up: null } } });
    hear();
    expect(said.at(-1)).toBe('A 10% fall would close your SOL trade, costing $2,986.');
    for (const off of offs) off();
  });

  // Catches: Home keeping no place for a sentence that is on its way, so that it pushes the trades down, or keeping one for good though nothing follows.
  it('says whether a sentence still follows: it comes, it may come, or nothing does', () => {
    const { deps, positions, dangers } = makeDeps();
    const { lines } = createLines(deps);
    const soon = () => {
      const is = lines.soon!.read();
      return is.is === 'known' ? is.value : is.is;
    };
    expect(soon()).toBe('no');

    // Nobody knows yet whether there is a trade.
    positions.set({ is: 'loading' });
    expect(soon()).toBe('maybe');

    // A trade without a stop, and what it could lose isn't read.
    positions.set({ is: 'known', at: NOW, value: [BARE_BTC] });
    dangers.set({ is: 'loading' });
    expect(soon()).toBe('comes');
    expect(lines.now.read()).toMatchObject({ value: null });

    // It is there, and then there is nothing to say.
    dangers.set({ is: 'known', at: NOW, value: [] });
    expect(soon()).toBe('no');
    expect(lines.now.read()).toMatchObject({ value: { moment: 'leave' } });

    // Can't be read is an answer: nothing is on its way.
    positions.set({ is: 'unknown', why: 'unavailable' });
    expect(soon()).toBe('no');
  });

  // Catches: a sentence somebody has silenced holding a place that stays empty, or one they haven't being told to nobody.
  it('knows that a sentence comes while it is still read whether this person silenced it', () => {
    const { deps } = makeDeps({ positions: [BARE_BTC] });
    const silence = cell<typeof EMPTY_SILENCE>({ is: 'loading' });
    const { lines } = createLines({ ...deps, silence: { ...deps.silence, read: silence.read, watch: silence.watch } });
    expect(lines.soon!.read()).toMatchObject({ value: 'comes' });
    silence.set({ is: 'known', at: NOW, value: EMPTY_SILENCE });
    expect(lines.soon!.read()).toMatchObject({ value: 'no' });
    expect(lines.now.read()).toMatchObject({ value: { moment: 'leave' } });
  });

  it('never blocks a closing draft in withDraft even when the daily limit is reached', () => {
    const { deps } = makeDeps({
      on: true,
      rules: {
        dayLoss: { now: { most: '300', hard: true }, coming: null },
        pause: { now: null, coming: null },
        count: { now: null, coming: null },
        done: null,
        today: { lost: '300', trades: null, until: TOMORROW },
        met: { rule: 'dayLoss', holds: true, words: 'Limit reached', until: TOMORROW },
      },
    });
    const { lines } = createLines(deps);
    expect(lines.withDraft?.({ do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' })).toBeNull();
    expect(
      lines.withDraft?.({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'quote', amount: '200' },
        kind: 'market',
        stop: 'none',
        target: 'none',
      })?.moment,
    ).toBe('day');
  });

  // Catches: safe money still in trading hidden behind today's daily-limit offer, and pressing "Later" once leaving Home stuck/blank instead of revealing the next waiting line.
  it('speaks safe money before the daily-limit offer and advances immediately on Later while keeping forced lines undeferred', () => {
    const safeShortfall = cell({
      is: 'known' as const,
      at: NOW,
      value: {
        id: 'start:safe-shortfall',
        moment: 'start' as const,
        urgency: 'safe-money' as const,
        words: 'Your $2,000 safe money is still in trading. Move it out?',
        button: 'Move $2,000',
        press: { do: 'move' as const, asset: 'USDC', amount: '2000', from: 'trading' as const, to: 'wallet' as const },
        stake: '2000',
        until: null,
      },
    });
    const { deps } = makeDeps({
      on: true,
      rules: {
        dayLoss: { now: null, coming: null },
        pause: { now: null, coming: null },
        count: { now: null, coming: null },
        done: null,
        today: { lost: '250', trades: null, until: TOMORROW },
        met: null,
      },
    });
    const { lines } = createLines({ ...deps, extraLines: [safeShortfall] });

    // Safe money still in trading speaks BEFORE the optional daily-limit setup offer.
    const first = lines.now.read();
    expect(first.is === 'known' ? first.value?.id : null).toBe('start:safe-shortfall');

    // One press of "Later" (ignore) defers safe-shortfall for this session and reveals day:offer immediately,
    // while persistent silence only records 1 ignore (requiring 3 across reloads to go permanently quiet).
    lines.ignore(first.is === 'known' && first.value ? first.value : { id: 'start:safe-shortfall', moment: 'start', until: null });
    const silenceAfterOne = deps.silence.read();
    expect(silenceAfterOne.is === 'known' ? silenceAfterOne.value.ignored['start:safe-shortfall'] : null).toBe(1);

    const second = lines.now.read();
    expect(second.is === 'known' ? second.value?.id : null).toBe('day:offer');

    // Second "Later" defers day:offer cleanly to calm silence.
    lines.ignore(second.is === 'known' && second.value ? second.value : { id: 'day:offer', moment: 'day', until: null });
    const afterBoth = lines.now.read();
    expect(afterBoth.is === 'known' ? afterBoth.value : 'unexpected').toBeNull();

    // Forced-close lines are never deferred even if ignore() is called.
    const forcedFeed = cell({
      is: 'known' as const,
      at: NOW,
      value: {
        id: 'open:near-liq:BTC-PERP',
        moment: 'open' as const,
        urgency: 'forced' as const,
        words: 'BTC is 4% from forced close.',
        button: 'Check BTC',
        press: { open: 'desk' as const, market: 'BTC-PERP' },
        stake: '500',
        until: null,
      },
    });
    const forcedLines = createLines({ ...deps, extraLines: [forcedFeed] }).lines;
    const forcedNow = forcedLines.now.read();
    expect(forcedNow.is === 'known' ? forcedNow.value?.id : null).toBe('open:near-liq:BTC-PERP');
    forcedLines.ignore(
      forcedNow.is === 'known' && forcedNow.value
        ? forcedNow.value
        : { id: 'open:near-liq:BTC-PERP', moment: 'open', urgency: 'forced', until: null },
    );
    const forcedStill = forcedLines.now.read();
    expect(forcedStill.is === 'known' ? forcedStill.value?.id : null).toBe('open:near-liq:BTC-PERP');
  });

  // Catches: deferring a bare BTC trade hiding a brand-new bare BTC trade in the same tab, or hiding the deferred bare trade from off-screen urgent notices.
  it('clears a deferred bare-trade id once the trade closes and keeps deferred bare trades visible to off-screen urgent notices', () => {
    let hidden = false;
    const { deps, positions, deliver } = makeDeps({ on: true, positions: [BARE_BTC] });
    const { lines, start } = createLines({ ...deps, isHidden: () => hidden });
    const stop = start();

    const first = lines.now.read();
    expect(first.is === 'known' ? first.value?.moment : null).toBe('leave');
    if (first.is === 'known' && first.value) lines.ignore(first.value);

    // Deferred on screen right away.
    const hiddenOnScreen = lines.now.read();
    expect(hiddenOnScreen.is === 'known' ? hiddenOnScreen.value : 'unexpected').toBeNull();

    // Still reaches the off-screen urgent notice watcher when the tab is left without adding a stop.
    hidden = true;
    positions.set({ is: 'known', at: NOW + 1_000, value: [{ ...BARE_BTC, mark: '89000', value: '17800' }] });
    expect(deliver).toHaveBeenCalledTimes(1);

    // Close BTC, then open a brand-new bare BTC trade in the same tab -> deferral cleared, warns again immediately!
    positions.set({ is: 'known', at: NOW + 2_000, value: [] });
    expect(lines.now.read()).toEqual({ is: 'known', value: null, at: NOW });
    positions.set({ is: 'known', at: NOW + 3_000, value: [{ ...BARE_BTC, openedAt: NOW + 3_000 }] });
    const reopened = lines.now.read();
    expect(reopened.is === 'known' ? reopened.value?.moment : null).toBe('leave');
    stop();
  });

  describe('a sentence put away belongs to one trade', () => {
    const BARE_SOL: Position = { ...BARE_BTC, market: 'SOL-PERP', openedAt: NOW - 60_000 };
    const NEXT_SOL: Position = { ...BARE_SOL, openedAt: NOW + 60_000 };
    const ID = 'leave:SOL-PERP:no-stop';
    const known = <T>(value: T) => ({ is: 'known' as const, at: NOW, value });
    const said = (lines: ReturnType<typeof createLines>['lines']): Line | null => {
      const now = lines.now.read();
      return now.is === 'known' ? now.value : null;
    };
    /** Three visits, and "Later" at each. */
    const putAwayThreeTimes = (deps: Parameters<typeof createLines>[0], id: string) => {
      for (let visit = 0; visit < 3; visit += 1) {
        const { lines } = createLines(deps);
        const line = said(lines);
        expect(line?.id).toBe(id);
        lines.ignore(line!);
        expect(said(lines)).toBeNull();
      }
    };

    // Catches: a new trade without a stop that nobody is ever told about, because an earlier one in the same coin was put away three times.
    it('stays quiet for that trade, also at the next visit, and is told again for the next trade in the same market', () => {
      const { deps, positions, deliver } = makeDeps({ positions: [BARE_SOL], hidden: true });
      putAwayThreeTimes(deps, ID);

      const { lines, start } = createLines(deps);
      expect(said(lines)).toBeNull();
      // While the page still reads when it was opened, too.
      positions.set(known([{ ...BARE_SOL, openedAt: null }]));
      expect(said(lines)).toBeNull();
      const stop = start();
      expect(deliver).not.toHaveBeenCalled();

      positions.set(known([]));
      positions.set(known([NEXT_SOL]));
      expect(said(lines)?.id).toBe(ID);
      expect(deliver).toHaveBeenCalledTimes(1);
      stop();
    });

    // Catches: two trades without a stop, and whoever puts the first one off never hears of the second.
    it('names the next trade without a stop, and the first one again once it lacks it anew', () => {
      const ETH: Position = { ...BARE_BTC, market: 'ETH-PERP', size: '1', mark: '3000', entry: '3000', value: '3000', liquidation: '2800' };
      const { deps, positions } = makeDeps({ positions: [BARE_SOL, ETH] });
      const { lines } = createLines(deps);
      expect(said(lines)?.id).toBe(ID);
      lines.ignore(said(lines)!);
      expect(said(lines)?.id).toBe('leave:ETH-PERP:no-stop');
      lines.ignore(said(lines)!);
      expect(said(lines)).toBeNull();
      // Neither comes back because the other one is asked first.
      positions.set(known([ETH, BARE_SOL]));
      expect(said(lines)).toBeNull();
      positions.set(known([ETH]));
      expect(said(lines)).toBeNull();
      positions.set(known([ETH, BARE_SOL]));
      expect(said(lines)?.id).toBe(ID);
    });

    // Catches: a Later that is forgotten because another order had the account read again.
    describe('holds while the account is read again after an order', () => {
      const ETH: Position = { ...BARE_SOL, market: 'ETH-PERP', size: '1', mark: '3000', entry: '3000', value: '3000', liquidation: '2800' };
      const BAD = { down: '0.2', up: '0.2' };
      const DAYS = { 'SOL-PERP': BAD, 'ETH-PERP': BAD };
      /** Both put off, and the line watched as Home does. */
      const bothPutOff = (first: readonly Position[] = [BARE_SOL, ETH]) => {
        const made = makeDeps({ positions: first });
        const worstDay = cell<Readonly<Record<string, WorstDayMove>>>(known(DAYS));
        let whose = 'one';
        const { lines } = createLines({ ...made.deps, worstDay, whose: () => whose });
        const seen: (string | undefined)[] = [];
        lines.now.watch(() => seen.push(said(lines)?.id));
        lines.ignore(said(lines)!);
        lines.ignore(said(lines)!);
        expect(said(lines)).toBeNull();
        seen.length = 0;
        return { ...made, worstDay, lines, seen, other: () => (whose = 'two') };
      };

      it('while the coins’ year, the account or the dangers are on their way', () => {
        const { worstDay, dangers, deps, seen, lines } = bothPutOff();
        worstDay.set(known({}));
        worstDay.set(known({ 'ETH-PERP': BAD }));
        worstDay.set(known(DAYS));
        const before = [deps.account.read(), dangers.read()] as const;
        deps.account.set({ is: 'loading' });
        deps.account.set(before[0]);
        dangers.set({ is: 'loading' });
        dangers.set(before[1]);
        expect(said(lines)).toBeNull();
        expect(seen).toEqual([]);
      });

      it('while its stops or the time it was opened are read, and when it was added to', () => {
        const { positions, seen, lines } = bothPutOff();
        positions.set(known([{ ...BARE_SOL, guardsRead: 'unknown' as const, guardsCome: true as const }, ETH]));
        positions.set(
          known([
            { ...BARE_SOL, size: '0.3', openedAt: null },
            { ...ETH, openedAt: null },
          ]),
        );
        positions.set(known([{ ...BARE_SOL, size: '0.3' }, ETH]));
        expect(said(lines)).toBeNull();
        expect(seen).toEqual([]);
      });

      it('once it is known when the trade was opened', () => {
        const { positions, lines } = bothPutOff([{ ...BARE_SOL, openedAt: null }, ETH]);
        positions.set(known([BARE_SOL, ETH]));
        expect(said(lines)).toBeNull();
        positions.set(known([NEXT_SOL, ETH]));
        expect(said(lines)?.id).toBe(ID);
      });

      it('but not for the next trade, for a danger that ended, or for somebody else', () => {
        const next = bothPutOff();
        next.worstDay.set(known({}));
        next.positions.set(known([NEXT_SOL, ETH]));
        next.worstDay.set(known(DAYS));
        expect(said(next.lines)?.id).toBe(ID);

        const turned = bothPutOff();
        turned.positions.set(known([{ ...BARE_SOL, side: 'short' as const, liquidation: '95700', openedAt: null }, ETH]));
        expect(said(turned.lines)?.id).toBe(ID);

        const ended = bothPutOff();
        ended.worstDay.set(known({ ...DAYS, 'SOL-PERP': { down: '0.01', up: '0.01' } }));
        expect(said(ended.lines)).toBeNull();
        ended.worstDay.set(known(DAYS));
        expect(said(ended.lines)?.id).toBe(ID);

        const other = bothPutOff();
        other.other();
        other.positions.set(known([{ ...BARE_SOL, openedAt: null }, ETH]));
        expect(said(other.lines)?.id).toBe(ID);
      });
    });

    // Catches: whoever put a trade without a stop off is never told that it is about to be closed by force.
    it('names a trade again under 10% and under 5% from liquidation, once each, and anew only after it was well away', () => {
      const at = (room: string | null, over: Partial<Position> = {}): Position => ({ ...BARE_SOL, room, ...over });
      const { deps, positions } = makeDeps({ positions: [at('0.12', { mark: '93000', liquidation: '81840', value: '18600' })] });
      const { lines } = createLines({
        ...deps,
        worstDay: cell(known({ 'SOL-PERP': { down: '0.2', up: '0.2' } })),
      });
      const go = (room: string | null) => positions.set(known([at(room)]));
      const later = () => lines.ignore(said(lines)!);
      expect(said(lines)?.id).toBe(ID);
      go('0.09');
      expect(said(lines)?.id).toBe(ID); // not put off yet: the same sentence stays
      go('0.12');
      later();
      expect(said(lines)).toBeNull();
      go('0.1');
      expect(said(lines)).toBeNull();
      go('0.0999');
      const near = said(lines)!;
      expect(near).toMatchObject({ id: `${ID}:near-0.1`, button: 'Set stop loss', urgency: 'unprotected', market: 'SOL-PERP' });
      expect(near.words).toMatch(/^SOL is under 10% from liquidation, with no stop loss\. That would cost up to \$[\d,.]+\.$/);
      later();
      expect(said(lines)).toBeNull();
      // It hovers at the step, and for a moment nobody knows how far it is.
      for (const room of ['0.11', null, '0.08', '0.149', '0.06']) {
        go(room);
        expect(said(lines)).toBeNull();
      }
      go('0.0499');
      expect(said(lines)?.words).toContain('SOL is under 5% from liquidation');
      later();
      for (const room of ['0.019', '0.07']) {
        go(room);
        expect(said(lines)).toBeNull();
      }
      go('0.15');
      expect(said(lines)).toBeNull();
      go('0.09');
      expect(said(lines)?.id).toBe(`${ID}:near-0.1`);
    });

    it('is not answered with a nearer step that the trade is past already, and rings no alert twice', () => {
      const near: Position = { ...BARE_SOL, room: '0.04' };
      const { deps, positions, deliver } = makeDeps({ positions: [near], hidden: true });
      const { lines, start } = createLines(deps);
      const stop = start();
      expect(deliver).toHaveBeenCalledTimes(1);
      lines.ignore(said(lines)!);
      expect(said(lines)).toBeNull();
      positions.set(known([{ ...near, room: '0.03' }]));
      expect(said(lines)).toBeNull();
      expect(deliver).toHaveBeenCalledTimes(1);
      stop();
    });

    it('starts at zero over a count that is stored under the bare id, and only that count speaks while nobody knows when it was opened', () => {
      const { deps, positions } = makeDeps({ positions: [{ ...BARE_SOL, openedAt: null }] });
      deps.silence.set({ ignored: { [ID]: 3 } });
      const { lines } = createLines(deps);
      expect(said(lines)).toBeNull();
      positions.set(known([BARE_SOL]));
      expect(said(lines)?.id).toBe(ID);
      putAwayThreeTimes(deps, ID);
      expect(said(createLines(deps).lines)).toBeNull();
    });

    it('leaves a line that is not about one trade quiet after three times, whatever trade is open', () => {
      const { deps, positions } = makeDeps({ positions: [BARE_SOL] });
      const sold: Line = {
        id: 'sold:1',
        moment: 'sold',
        words: 'Your stop loss sold.',
        button: 'OK',
        press: { open: 'dismiss' },
        stake: '5',
        until: null,
        market: 'SOL-PERP',
      };
      const only = { ...deps, speakers: [() => sold] };
      putAwayThreeTimes(only, 'sold:1');
      expect(deps.silence.read()).toMatchObject({ value: { ignored: { 'sold:1': 3 } } });
      positions.set(known([NEXT_SOL]));
      expect(said(createLines(only).lines)).toBeNull();
    });

    // Catches: one trade told twice to a phone, or the next one never, when it changed while no page was open.
    it('sends the notice in the background once for each trade', () => {
      const { deps, positions, deliver } = makeDeps({ positions: [{ ...BARE_SOL, openedAt: null }], hidden: true });
      const visit = (...seen: Position[]) => {
        const stop = createLines(deps).start();
        for (const one of seen) positions.set(known([one]));
        stop();
      };
      visit(BARE_SOL);
      visit(BARE_SOL);
      expect(deliver).toHaveBeenCalledTimes(1);
      positions.set(known([{ ...NEXT_SOL, openedAt: null }]));
      visit(NEXT_SOL);
      visit(NEXT_SOL);
      expect(deliver).toHaveBeenCalledTimes(2);
    });

    it('makes room by forgetting the trades opened longest ago, never another line or the one being put away', () => {
      const ignored = { [ID]: 9, 'win:2026-12-26': 1, [tradeKey(ID, 1)]: 3, [tradeKey(ID, 2)]: 3, [tradeKey(ID, 3)]: 3 };
      expect(Object.keys(withoutOldTrades(ignored, 4, { [tradeKey(ID, 1)]: 1 }))).toEqual([
        ID,
        'win:2026-12-26',
        tradeKey(ID, 1),
        tradeKey(ID, 3),
      ]);
      expect(withoutOldTrades(ignored, 5, {})).toEqual(ignored);
    });
  });
});

/** The same reading once it is of before, and as one of now again. */
const aging =
  <T>(one: Cell<T>) =>
  (now: 'old' | 'known', at = NOW): void => {
    const from = one.read();
    if ('value' in from) one.set({ is: now, value: from.value, at });
  };

describe('the sentence on Home once the account can’t be read any more', () => {
  const known = <T>(value: T) => ({ is: 'known', at: NOW, value }) as const,
    old = <T>(value: T, at = NOW - 90 * 60_000) => ({ is: 'old', at, value }) as const;
  const said = (lines: ReturnType<typeof createLines>['lines']): Line | null => {
    const now = lines.now.read();
    return 'value' in now ? now.value : null;
  };

  // Catches: "would close your BTC trade" with a loss in dollars and a ready stop, standing there as if it were of now long after the connection went.
  it.each(['positions', 'orders', 'dangers', 'account'] as const)(
    'takes the amount back while the sentence stands, with %s old',
    (which) => {
      const { deps, positions, dangers } = makeDeps({ positions: [BARE_BTC] });
      const put = { positions: aging(positions), orders: aging(deps.orders), dangers: aging(dangers), account: aging(deps.account) }[which];
      const { lines, start } = createLines(deps);
      const stop = start();
      const seen: (Line | null)[] = [];
      const off = lines.now.watch(() => void seen.push(said(lines)));
      const fresh = said(lines)!;
      expect(fresh.words).toMatch(/would close your BTC trade/);
      put('old', NOW - 90 * 60_000);
      const then = said(lines)!;
      expect(seen.at(-1)).toEqual(then);
      expect(then).toMatchObject({ id: fresh.id, moment: 'leave', stake: '0', press: { open: 'desk', market: 'BTC-PERP' }, unread: true });
      expect(then.words).toMatch(/^BTC: current risk can’t be confirmed\. Your account was last read .*at \d\d:\d\d\.$/);
      expect(then.words + then.button).not.toMatch(/\$|%|would close/);
      expect(then.figures).toBeUndefined();
      // and it is back, whole, as soon as it is read again
      put('known');
      expect(said(lines)).toEqual(fresh);
      expect(seen.at(-1)).toEqual(fresh);
      off();
      stop();
    },
  );

  // Catches: a sentence that was put away and comes back only because the connection went.
  it('stays put away when the account goes old, and after it is back', () => {
    const { deps, positions } = makeDeps({ positions: [BARE_BTC] });
    const { lines, start } = createLines(deps);
    const stop = start();
    lines.dismiss(said(lines)!);
    expect(said(lines)).toBeNull();
    positions.set(old([BARE_BTC]));
    expect(said(lines)).toBeNull();
    positions.set(known([BARE_BTC]));
    expect(said(lines)).toBeNull();
    stop();
  });

  it('says of a limit that was reached that it holds, and no longer how much was lost', () => {
    const reached: Rules = {
      dayLoss: { now: { most: '300', hard: true }, coming: null },
      pause: { now: null, coming: null },
      count: { now: null, coming: null },
      done: null,
      today: { lost: '312.4', trades: null, until: TOMORROW },
      met: { rule: 'dayLoss', holds: true, words: 'Limit reached', until: TOMORROW },
    };
    const { deps, rules } = makeDeps({ rules: reached });
    const { lines, start } = createLines(deps);
    const stop = start();
    const fresh = said(lines)!;
    expect(fresh.moment).toBe('day');
    rules.set(old(reached));
    expect(said(lines)).toMatchObject({
      id: fresh.id,
      moment: 'day',
      words: expect.stringContaining(`$300 limit you set today. No new trades until ${BEGINS}.`),
    });
    expect(said(lines)!.words).not.toContain('312');
    rules.set(known(reached));
    expect(said(lines)).toEqual(fresh);
    stop();
  });

  // Catches: "tomorrow 08:00" of an evening still on Home after midnight, a whole day too late (#20757).
  it('says the hour of the new day by the clock of now, also when midnight passes and nothing else changes', () => {
    const until = new Date(2026, 11, 27, 8, 0).getTime();
    let clock = new Date(2026, 11, 26, 23, 59).getTime();
    const reached: Rules = {
      dayLoss: { now: { most: '2', hard: true }, coming: null },
      pause: { now: null, coming: null },
      count: { now: null, coming: null },
      done: null,
      today: { lost: '4.24', trades: null, until },
      met: { rule: 'dayLoss', holds: true, words: 'Limit reached', until },
    };
    const { deps, rules } = makeDeps({ rules: reached });
    const { lines, start } = createLines({ ...deps, now: () => clock });
    const stop = start();
    expect(said(lines)!.words).toMatch(/No new trades until tomorrow 08:00\.$/);
    clock += 2 * 60_000;
    rules.set({ is: 'known', value: reached, at: clock });
    expect(said(lines)!.words).toMatch(/No new trades until 08:00\.$/);
    // And while the limits can't be read.
    rules.set({ is: 'old', value: reached, at: clock });
    expect(said(lines)!.words).toBe('Reached the $2 limit you set today. No new trades until 08:00.');
    stop();
  });

  // Catches: a warning to a closed app that is sent a second time, or taken back, because a page lost its connection.
  it('sends a phone the same one warning, and no second one', () => {
    const { deps, positions, deliver } = makeDeps({ positions: [BARE_BTC], hidden: true });
    const stop = createLines(deps).start();
    expect(deliver).toHaveBeenCalledTimes(1);
    positions.set(old([BARE_BTC]));
    positions.set(known([BARE_BTC]));
    expect(deliver).toHaveBeenCalledTimes(1);
    stop();
  });
});
