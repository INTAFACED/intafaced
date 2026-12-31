import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReaderFetch } from './door.js';
import { InfoLine } from './info.js';

beforeEach(() => vi.useFakeTimers({ now: Date.UTC(2026, 11, 24) }));
afterEach(() => vi.useRealTimers());

const fetchImpl: ReaderFetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => '[]' });

// Catches: many people copying a public account at once, and nobody's chart loading for the rest of that minute.
it('copies of public accounts take no more than their share, and a chart never waits behind them', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  let let_in = 0;
  for (let i = 0; i < 100; i += 1) void line.room(20, 'person').then(() => (let_in += 1));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(let_in).toBe(28);
  const chart = vi.fn();
  void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person').answer.then(chart);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(chart).toHaveBeenCalledTimes(1);

  // The exchange said "too often" to the other reader: nobody at this address asks until that is over.
  line.held(10_000);
  const after = vi.fn();
  void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'first').answer.then(after);
  await vi.advanceTimersByTimeAsync(9_000);
  expect(after).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(after).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(let_in).toBe(100);
  line.close();
});

// Catches: the past of a copied account never arriving on the beta, where every restart leaves hundreds of our own charts to load first.
it('the past of a copied account comes before what nobody waits for, and leaves the next person room', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const loaded = vi.fn();
  for (let i = 0; i < 500; i += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'later').answer.then(loaded, () => undefined);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(loaded).toHaveBeenCalledTimes(20);
  let past = 0;
  for (let i = 0; i < 20; i += 1) void line.room(20, 'past').then(() => (past += 1));
  await vi.advanceTimersByTimeAsync(100);
  expect(past).toBe(6);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(past).toBe(12);

  const account = vi.fn();
  // a very large one: twenty-two questions, all at once
  for (let i = 0; i < 22; i += 1) void line.room(20, 'person').then(account);
  await vi.advanceTimersByTimeAsync(100);
  expect(account).toHaveBeenCalledTimes(22);
  await vi.advanceTimersByTimeAsync(240_000);
  expect(past).toBe(20);
  line.close();
});

// Catches: somebody's account waiting behind the charts of a busy minute, until the page said that the exchange didn't answer (seen on the beta, 25 Dec 2026).
it('an account that somebody waits for goes before the charts, and however many come, a third of each minute stays with the charts', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const draw = () => line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person').answer;
  const [charts, account] = [vi.fn(), vi.fn()];
  for (let i = 0; i < 100; i += 1) void draw().then(charts, () => undefined);
  await vi.advanceTimersByTimeAsync(100);
  expect(charts.mock.calls.length).toBeGreaterThanOrEqual(30);
  for (let i = 0; i < 200; i += 1) void line.room(20, 'person').then(account, () => undefined);
  await vi.advanceTimersByTimeAsync(100);
  expect(account.mock.calls.length).toBeGreaterThanOrEqual(14);

  await vi.advanceTimersByTimeAsync(60_000);
  charts.mockClear();
  for (let second = 0; second < 60; second += 1) {
    void draw().then(charts, () => undefined);
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(charts.mock.calls.length * 20).toBeGreaterThanOrEqual(1_000 / 3);
  line.close();
});

// Catches: an account copied right after another one that waits for the prices of the coins behind everything that one still asks, until the page said that
// the exchange didn't answer (seen on the beta, 25 Dec 2026).
it('what every account needs is asked at once, however much is still asked about the accounts before it', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  for (let i = 0; i < 40; i += 1) void line.room(20, 'person');
  for (let i = 0; i < 40; i += 1) void line.room(20, 'past');
  const [prices, next] = [vi.fn(), vi.fn()];
  void line.room(20, 'first').then(prices);
  void line.room(20, 'person').then(next);
  await vi.advanceTimersByTimeAsync(100);
  expect([prices.mock.calls.length, next.mock.calls.length]).toEqual([1, 0]);
  line.close();
});

// Catches: the second account of a minute waiting for its last day because our own charts filled what the first one had left (the beta, 25 Dec 2026).
it('while accounts are copied, what nobody waits for holds back, so the next one finds room', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const [ahead, second] = [vi.fn(), vi.fn()];
  void line.room(20, 'person');
  await vi.advanceTimersByTimeAsync(100);
  for (let i = 0; i < 100; i += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'later').answer.then(ahead, () => undefined);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(ahead).toHaveBeenCalledTimes(5);
  for (let i = 0; i < 27; i += 1) void line.room(20, 'person').then(second);
  await vi.advanceTimersByTimeAsync(100);
  expect(second).toHaveBeenCalledTimes(27);
  line.close();
});

// Catches: the ten minutes of a pasted account standing still for up to a minute, because our own charts went on beside it and a search had less room
// than one busy account needs (two of twelve accounts on the beta, 26 Dec 2026).
it('an account and the search for its ten minutes find their room in one minute, and our own charts wait', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const [charts, account, search] = [vi.fn(), vi.fn(), vi.fn()];
  for (let i = 0; i < 12; i += 1) void line.room(20, 'person').then(account);
  for (let i = 0; i < 32; i += 1) void line.room(20, 'replay').then(search);
  for (let i = 0; i < 20; i += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'later').answer.then(charts, () => undefined);
  await vi.advanceTimersByTimeAsync(1_000);
  expect([account.mock.calls.length, search.mock.calls.length, charts.mock.calls.length]).toEqual([12, 32, 0]);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(charts).toHaveBeenCalledTimes(20);
  line.close();
});

// Catches: a reading that waited fifteen seconds in our own line, and nothing that says so but "the exchange didn't answer".
it('says what each turn asked in the last minute, and how long somebody waited in it', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  for (let i = 0; i < 20; i += 1) void line.room(20, 'past');
  await vi.advanceTimersByTimeAsync(1_000);
  expect(line.report()).toMatchObject({ past: { asked: 6, weight: 120, waitedMs: 0 }, person: { asked: 0, weight: 0 }, waiting: 0 });
  await vi.advanceTimersByTimeAsync(60_000);
  const { past } = line.report();
  expect(past).toMatchObject({ asked: 6, weight: 120 });
  expect(past.waitedMs).toBeGreaterThan(58_000);
  expect(line.report().past).toEqual({ asked: 0, weight: 0, waitedMs: 0 });
  line.close();
});

// Catches: public replay lookups starving live prices, books, or charts, or cancelled lookups continuing to spend weight.
it('keeps replay lookups on their own small budget behind live traffic and drops cancelled reads immediately', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  let replaySent = 0;
  const controllers: AbortController[] = [];
  for (let i = 0; i < 40; i += 1) {
    const controller = new AbortController();
    controllers.push(controller);
    void line.room(20, 'replay', controller.signal).then(
      () => (replaySent += 1),
      () => undefined,
    );
  }
  await vi.advanceTimersByTimeAsync(100);
  // Dedicated replay ceiling (720 weight/min = 36 reads of weight 20) leaves two fifths of the 1,200/min exchange cap free.
  expect(replaySent).toBe(36);

  // Live listings (first), live wide books and charts (person), and account copies (room/person) all go through with zero wait.
  const [liveBook, liveChart, liveCopy] = [vi.fn(), vi.fn(), vi.fn()];
  void line.ask({ type: 'l2Book', coin: 'BTC', figures: 3 }, 'person').answer.then(liveBook);
  void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'first').answer.then(liveChart);
  void line.room(20, 'person').then(liveCopy);
  await vi.advanceTimersByTimeAsync(100);
  expect([liveBook.mock.calls.length, liveChart.mock.calls.length, liveCopy.mock.calls.length]).toEqual([1, 1, 1]);
  const report = line.report();
  expect(report.person.waitedMs).toBe(0);
  expect(report.first.waitedMs).toBe(0);
  expect(report.replay.weight).toBe(720);

  // Cancelling all remaining queued replay requests removes them immediately so they spend zero weight in the next minute.
  for (const c of controllers.slice(36)) c.abort();
  await vi.advanceTimersByTimeAsync(65_000);
  expect(replaySent).toBe(36);
  expect(line.report()).toMatchObject({ replay: { asked: 0, weight: 0 }, waiting: 0 });
  line.close();
});

// Catches: background read-ahead starving a single large replay lookup behind a 500 cap, or replay weight tripping live person pacing at 600.
it('lets replay use its full 480 budget beside background read-ahead without tripping live person pacing', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  // Background read-ahead spends 200 weight first.
  const laterDone = vi.fn();
  for (let i = 0; i < 10; i += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'later').answer.then(laterDone);
  await vi.advanceTimersByTimeAsync(100);
  expect(laterDone).toHaveBeenCalledTimes(10);

  // A 480-weight replay lookup runs right beside it with zero wait (200 + 480 = 680 <= 780).
  const replayDone = vi.fn();
  for (let i = 0; i < 24; i += 1) void line.room(20, 'replay').then(replayDone);
  await vi.advanceTimersByTimeAsync(100);
  expect(replayDone).toHaveBeenCalledTimes(24);

  // Meanwhile five weight-20 live person charts (680 -> 780 total) still get zero pacing wait despite total weight exceeding 600.
  const personDone = vi.fn();
  for (let i = 0; i < 5; i += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person').answer.then(personDone);
  await vi.advanceTimersByTimeAsync(100);
  expect(personDone).toHaveBeenCalledTimes(5);

  const report = line.report();
  expect(report.replay).toMatchObject({ asked: 24, weight: 480, waitedMs: 0 });
  expect(report.person).toMatchObject({ asked: 5, weight: 100, waitedMs: 0 });
  line.close();
});

// Catches: whoever sets aside the most an answer can cost keeping all of it for a minute, so that everybody behind them waits for nothing.
it('what a trader gives back of their share goes to the next one at once, and no more than was taken', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  // Somebody opened a chart, so the past of traders has its smaller share.
  void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person');
  const first = line.room(300, 'follow');
  await vi.advanceTimersByTimeAsync(100);
  const next = vi.fn();
  void line.room(120, 'follow').then(next);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(next).not.toHaveBeenCalled();
  (await first)?.(100);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(next).not.toHaveBeenCalled();
  (await first)?.(20);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(next).toHaveBeenCalledTimes(1);
  // More than was taken is never given back.
  (await first)?.(10_000);
  const [fits, over] = [vi.fn(), vi.fn()];
  void line.room(180, 'follow').then(fits);
  void line.room(20, 'follow').then(over, () => undefined);
  await vi.advanceTimersByTimeAsync(1_000);
  expect([fits.mock.calls.length, over.mock.calls.length]).toEqual([1, 0]);
  line.close();
});

// Catches: "Finding the costliest ten minutes" for more than 80 seconds, because one of a hundred waiting charts was always first in line and only
// waited for its pace, with half of the minute unused (seen on the beta, 26 Dec 2026).
it('gives a search its turn while more charts wait than the line can bring, and brings about as many charts beside it', async () => {
  const minutes = async (search: boolean): Promise<{ charts: number; searched: number; doneMs: number | null }> => {
    const line = new InfoLine(fetchImpl, Date.now);
    let [charts, searched] = [0, 0];
    let doneMs: number | null = null;
    // Every chart that came is followed by the next one somebody wants, and all of them are asked for again every five seconds.
    const wanted = new Set<ReturnType<InfoLine['ask']>>();
    const chart = () => {
      const asked = line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person');
      wanted.add(asked);
      asked.answer.then(
        () => {
          charts += 1;
          wanted.delete(asked);
          chart();
        },
        () => undefined,
      );
    };
    for (let i = 0; i < 100; i += 1) chart();
    await vi.advanceTimersByTimeAsync(10_000);
    const from = Date.now();
    if (search)
      for (let i = 0; i < 14; i += 1)
        void line.room(20, 'replay').then(() => {
          searched += 1;
          if (searched === 14) doneMs = Date.now() - from;
        });
    for (let i = 0; i < 36; i += 1) {
      for (const asked of wanted) asked.want('person');
      await vi.advanceTimersByTimeAsync(5_000);
    }
    line.close();
    return { charts, searched, doneMs };
  };
  const [alone, beside] = [await minutes(false), await minutes(true)];
  expect(beside.searched).toBe(14);
  expect(beside.doneMs).toBeLessThanOrEqual(60_000);
  expect(beside.charts).toBeGreaterThan(alone.charts * 0.8);
});

it('bypasses the per-minute weight throttle only when unpaced is enabled for offline test markets', async () => {
  const unpaced = new InfoLine(fetchImpl, Date.now, true);
  const done: Promise<unknown>[] = [];
  for (let i = 0; i < 30; i += 1) {
    done.push(unpaced.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'later').answer);
  }
  await Promise.all(done);
  // 30 reads x 20 weight = 600 > MOST_WEIGHT.later (400), yet all 30 complete with zero wait when unpaced.
  expect(unpaced.report().later).toEqual({ asked: 30, weight: 600, waitedMs: 0 });
  unpaced.close();
});

// Catches: the order book in wide steps timing out behind charts, or behind the funding rates of a full hour (seen on the beta, 26 Dec 2026); and many
// such books taking the room that money needs, or going past what the exchange allows one address.
it('a wide book comes at once in the fullest minute, and however many are asked, money keeps nine tenths of its room', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const [money, charts, books] = [vi.fn(), vi.fn(), vi.fn()];
  const book = (coin: string) => line.ask({ type: 'l2Book', coin, figures: 3 }, 'person').answer;
  for (let i = 0; i < 300; i += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'first').answer.then(money, () => undefined);
  for (let i = 0; i < 100; i += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person').answer.then(charts, () => undefined);
  await vi.advanceTimersByTimeAsync(1_000);
  expect([money.mock.calls.length, charts.mock.calls.length]).toEqual([50, 0]);

  void book('BTC').then(books);
  await vi.advanceTimersByTimeAsync(0);
  expect(books).toHaveBeenCalledTimes(1);

  for (let i = 0; i < 400; i += 1) void book(`COIN${i}`).then(books, () => undefined);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(books).toHaveBeenCalledTimes(50);

  line.report();
  await vi.advanceTimersByTimeAsync(60_000);
  const { first, person } = line.report();
  expect(first.weight).toBeGreaterThanOrEqual(900);
  expect(first.weight + person.weight).toBeLessThanOrEqual(1_100);
  line.close();
});

// Catches: no chart for four minutes after a full hour, because the funding of 180 held markets was read before it (seen on the beta, 26 Dec 2026).
it('at a full hour a chart comes at once however many markets are owed, and those get a small share of each minute, also in a full one', async () => {
  const hour = async (markets: number) => {
    const line = new InfoLine(fetchImpl, Date.now);
    const [owed, charts] = [vi.fn(), vi.fn()];
    const now = Date.now();
    for (let i = 0; i < markets; i += 1)
      void line.ask({ type: 'fundingHistory', coin: `C${i}`, startMs: now - 1_000, endMs: now }, 'owed').answer.then(owed, () => undefined);
    const draw = () => line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person').answer.then(charts, () => undefined);
    for (let i = 0; i < 25; i += 1) void draw();
    await vi.advanceTimersByTimeAsync(0);
    const atOnce = [owed.mock.calls.length, charts.mock.calls.length];
    // More charts are wanted than a minute holds.
    for (let second = 0; second < 180; second += 1) {
      void draw();
      await vi.advanceTimersByTimeAsync(1_000);
    }
    line.close();
    return { atOnce, owed: owed.mock.calls.length, charts: charts.mock.calls.length };
  };
  const [full, quiet] = [await hour(180), await hour(0)];
  expect(full.atOnce).toEqual([6, 25]);
  expect(quiet.atOnce).toEqual([0, 25]);
  // Six a minute, also while the charts take all they may have.
  expect(full.owed).toBeGreaterThanOrEqual(18);
  expect(full.owed).toBeLessThanOrEqual(24);
  expect(quiet.charts - full.charts).toBeLessThanOrEqual(full.owed);
});

// Catches: a chart without the minutes in which its question waited for its turn (26 Dec 2026).
it('a question that goes up to now asks up to the moment it goes out', async () => {
  const bodies: { req: { endTime: number } }[] = [];
  const line = new InfoLine(async (url, init) => (bodies.push(JSON.parse(init.body)), fetchImpl(url, init)), Date.now);
  const askedMs = Date.now();
  line.held(20_000);
  const want = { type: 'candleSnapshot', coin: 'BTC', interval: '1m', startMs: askedMs - 60_000, endMs: askedMs } as const;
  const asked = line.ask({ ...want, toNow: true }, 'first');
  const past = line.ask(want, 'first');
  expect(asked.sentMs()).toBeNull();
  await vi.advanceTimersByTimeAsync(25_000);
  await Promise.all([asked.answer, past.answer]);
  expect(asked.sentMs()).toBeGreaterThanOrEqual(askedMs + 20_000);
  expect(bodies.map(({ req }) => req.endTime).sort((a, b) => a - b)).toEqual([askedMs, asked.sentMs()]);
  line.close();
});

// Catches: somebody asking what following a trader would have left, and everybody else's charts and accounts standing still meanwhile.
it('months of a trader go out in a small share of each minute, and everybody who waits for less goes first', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const [months, charts, account] = [vi.fn(), vi.fn(), vi.fn()];
  const ask = (times: number) => {
    for (let i = 0; i < times; i += 1) void line.room(20, 'follow').then(months);
  };
  // Nobody is looking at anything, so it may take more.
  ask(40);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(months.mock.calls.length * 20).toBe(600);
  await vi.advanceTimersByTimeAsync(130_000);
  expect(months).toHaveBeenCalledTimes(40);
  months.mockClear();
  for (let i = 0; i < 20; i += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person').answer.then(charts);
  ask(60);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(charts).toHaveBeenCalledTimes(20);
  expect(months.mock.calls.length * 20).toBe(300);
  // An account that somebody pastes in the next minute finds all that it needs, and the months wait for it.
  await vi.advanceTimersByTimeAsync(58_000);
  for (let i = 0; i < 28; i += 1) void line.room(20, 'person').then(account);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(account).toHaveBeenCalledTimes(28);
  const before = months.mock.calls.length;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(months.mock.calls.length).toBe(before);
  await vi.advanceTimersByTimeAsync(240_000);
  expect(months).toHaveBeenCalledTimes(60);
  line.close();
});

// Catches: what follows somebody's question about a trader standing still for minutes after every start, because ten-minute lookups that nobody asked for
// went first and counted as somebody's account (seen on the beta, 30 Dec 2026).
it('what is looked up ahead takes nothing from whoever waits, and still goes on beside them', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const [ahead, months, account] = [vi.fn(), vi.fn(), vi.fn()];
  for (let i = 0; i < 100; i += 1) void line.room(20, 'ahead').then(ahead);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(ahead.mock.calls.length * 20).toBe(560);
  // Whoever asks about a trader now finds their share, and it stays theirs minute after minute.
  void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person');
  for (let i = 0; i < 45; i += 1) void line.room(20, 'follow').then(months);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(months.mock.calls.length * 20).toBe(300);
  await vi.advanceTimersByTimeAsync(122_000);
  expect(months).toHaveBeenCalledTimes(45);
  expect(ahead.mock.calls.length * 20).toBeGreaterThan(1_000);
  // Somebody pastes an account: nothing is looked up ahead until they have it.
  await vi.advanceTimersByTimeAsync(120_000);
  ahead.mockClear();
  for (let i = 0; i < 12; i += 1) void line.room(20, 'person').then(account);
  for (let i = 0; i < 10; i += 1) void line.room(20, 'ahead').then(ahead);
  await vi.advanceTimersByTimeAsync(1_000);
  expect([account.mock.calls.length, ahead.mock.calls.length]).toEqual([12, 0]);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(ahead).toHaveBeenCalledTimes(10);
  line.close();
});

// Catches: a trader's months that take twenty minutes, held at their own small share while what nobody asked for goes on beside them (seen on the beta,
// 31 Dec 2026), and charts or an account that wait for it.
it('whoever waits for a trader goes before what is looked up ahead, and takes no more than that would have', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const [ahead, months, charts, account] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
  void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person');
  for (let i = 0; i < 100; i += 1) void line.room(20, 'follow').then(months, () => undefined);
  for (let i = 0; i < 100; i += 1) void line.room(20, 'ahead').then(ahead, () => undefined);
  await vi.advanceTimersByTimeAsync(1_000);
  expect([months.mock.calls.length * 20, ahead.mock.calls.length]).toEqual([540, 0]);
  // Ten charts opened now come at once, and somebody who pastes an account stops both until they have it.
  for (let i = 0; i < 10; i += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'person').answer.then(charts);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(charts).toHaveBeenCalledTimes(10);
  await vi.advanceTimersByTimeAsync(57_500);
  for (let i = 0; i < 12; i += 1) void line.room(20, 'person').then(account);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(account).toHaveBeenCalledTimes(12);
  const before = months.mock.calls.length;
  await vi.advanceTimersByTimeAsync(20_000);
  expect((months.mock.calls.length - before) * 20).toBeLessThanOrEqual(300);
  expect(ahead).not.toHaveBeenCalled();
  line.close();
});

// Catches: a reading that asks for one piece after the other and waits fifteen seconds for each, because what nobody asked for took every bit of room in
// between (seen on the beta, 31 Dec 2026: 303 of a minute for the reading, 319 for that).
it('what is looked up ahead doesn’t fill the minute between two pieces of a trader’s months', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  let [months, ahead] = [0, 0];
  const looking = setInterval(
    () => void line.ask({ type: 'l2Book', coin: 'BTC', figures: 3 }, 'person').answer.catch(() => undefined),
    5_000,
  );
  // As on the beta: the ones ahead are there first, and each asks a little.
  for (let i = 0; i < 400; i += 1)
    void line.room(7, 'ahead').then(
      () => (ahead += 7),
      () => undefined,
    );
  await vi.advanceTimersByTimeAsync(30_000);
  // A reading asks for the next piece once it has the one before.
  let isReading = true;
  const reading = (async () => {
    while (isReading) {
      await line.room(104, 'follow');
      months += 104;
    }
  })().catch(() => undefined);
  await vi.advanceTimersByTimeAsync(60_000);
  [months, ahead] = [0, 0];
  await vi.advanceTimersByTimeAsync(180_000);
  expect(months / 3).toBeGreaterThan(400);
  expect(ahead / 3).toBeGreaterThan(50);
  expect((months + ahead) / 3).toBeLessThan(880);
  isReading = false;
  clearInterval(looking);
  line.close();
  await reading;
});

// Catches: the strategy lab's first price history never coming, because hundreds of charts nobody had opened stood in the same line before it.
it('a history somebody waits for does not stand behind the charts of a start', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  for (let i = 0; i < 500; i += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'later').answer.catch(() => undefined);
  // People look around all the time, so what nobody waits for has little room as well.
  const looking = setInterval(
    () => void line.ask({ type: 'l2Book', coin: 'BTC', figures: 3 }, 'person').answer.catch(() => undefined),
    5_000,
  );
  await vi.advanceTimersByTimeAsync(60_000);
  const [candles, rates] = [vi.fn(), vi.fn()];
  const hours = { coin: 'BTC', startMs: 0, endMs: 984 * 3_600_000 - 1 };
  void line.ask({ type: 'candleSnapshot', interval: '1h', ...hours }, 'follow').answer.then(candles);
  void line.ask({ type: 'fundingHistory', ...hours }, 'follow').answer.then(rates);
  await vi.advanceTimersByTimeAsync(1_000);
  expect([candles.mock.calls.length, rates.mock.calls.length]).toEqual([1, 1]);
  clearInterval(looking);
  line.close();
});

// Catches: an uninterrupted stream of speculative account lookups leaving every closed hour unread.
it('collects scheduled candles beside speculative lookups without delaying charts or spending more per minute', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const start = Date.now();
  const want = (coin: string) => ({
    type: 'candleSnapshot' as const,
    coin,
    interval: '30m',
    startMs: start - 1_800_000,
    endMs: start,
    toNow: true as const,
  });
  const ignore = () => undefined;
  const look = setInterval(() => {
    void line.ask({ type: 'l2Book', coin: 'BTC', figures: 3 }, 'person').answer.catch(ignore);
  }, 5_000);
  for (let n = 0; n < 500; n++) void line.room(7, 'ahead').catch(ignore);
  const waiting = Array.from({ length: 80 }, (_, i) => {
    const read = line.ask(want(i ? 'M' + i : 'BTC'), 'later');
    void read.answer.catch(ignore);
    return read;
  });
  expect(line.report().ahead.weight).toBe(560);
  expect(waiting[0]!.sentMs()).toBeNull();
  for (let minute = 1; minute <= 3; minute++) {
    await vi.advanceTimersByTimeAsync(60_000);
    const report = line.report();
    expect(report.person).toMatchObject({ asked: 12, waitedMs: 0 });
    expect(report.later.asked).toBeGreaterThanOrEqual(7);
    expect(report.later.weight + report.person.weight).toBeLessThanOrEqual(200);
    expect(report.ahead.weight).toBeGreaterThan(300);
    expect(report.later.weight + report.ahead.weight).toBeLessThanOrEqual(560);
  }
  expect(waiting[0]!.sentMs()).toBe(start + 60_000);
  clearInterval(look);
  line.close();
});

// Catches: keeping the larger background queue idle when a chart couldn't go even with that whole queue gone.
it('leaves room for both background queues when foreground reads alone keep one waiting', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const ask = { type: 'metaAndAssetCtxs' as const, dex: '' };
  for (let n = 0; n < 200; n++) void line.room(20, 'ahead').catch(() => undefined);
  const later = line.ask(ask, 'later');
  void later.answer.catch(() => undefined);
  expect(line.report().ahead.weight).toBe(560);
  await vi.advanceTimersByTimeAsync(40_000);
  for (let n = 0; n < 11; n++) await line.ask(ask, 'person').answer;
  await vi.advanceTimersByTimeAsync(20_000);
  const report = line.report();
  expect(report.person).toMatchObject({ weight: 220, waitedMs: 0 });
  expect(report.ahead.weight).toBe(340);
  expect(later.sentMs()).toBeNull();
  // The speculative reads now have to drain. Whoever opens a chart or needs a price still goes first.
  await vi.advanceTimersByTimeAsync(45_000);
  await line.ask(ask, 'person').answer;
  await line.ask(ask, 'first').answer;
  expect(line.report()).toMatchObject({ person: { asked: 1, waitedMs: 0 }, first: { asked: 1, waitedMs: 0 } });
  await vi.advanceTimersByTimeAsync(15_000);
  expect(later.sentMs()).toBe(Date.now());
  line.close();
});

// Catches: scans that can't check most markets for hours after a start, because what lists are made of stood behind everything nobody waits for: beside
// people two to four markets a minute, of 346 (seen on the beta, 31 Dec 2026). And charts, an account or the whole minute paying for it.
it('reads the lines of every market within half an hour of a start, beside people and lookups, and takes only what those lookups would have', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const ignore = () => undefined;
  const want = (coin: string) => ({
    type: 'candleSnapshot' as const,
    coin,
    interval: '1m',
    startMs: Date.now() - 1_800_000,
    endMs: Date.now(),
    toNow: true as const,
  });
  // As on the beta: people look at books, and lookups that nobody asked for and older background charts never end.
  const look = setInterval(() => void line.ask({ type: 'l2Book', coin: 'BTC', figures: 3 }, 'person').answer.catch(ignore), 1_200);
  for (let n = 0; n < 1_500; n += 1) void line.room(7, 'ahead').catch(ignore);
  for (let n = 0; n < 300; n += 1) void line.ask({ type: 'metaAndAssetCtxs', dex: '' }, 'later').answer.catch(ignore);
  let read = 0;
  for (let n = 0; n < 346; n += 1) void line.ask(want(`M${n}`), 'lines').answer.then(() => (read += 1), ignore);
  const [charts, account] = [vi.fn(), vi.fn()];
  line.report();
  for (let minute = 1; minute <= 29; minute += 1) {
    if (minute === 10) for (let n = 0; n < 8; n += 1) void line.ask(want(`C${n}`), 'person').answer.then(charts, ignore);
    if (minute === 15) for (let n = 0; n < 12; n += 1) void line.room(20, 'person').then(account);
    await vi.advanceTimersByTimeAsync(1_000);
    if (minute === 10) expect(charts).toHaveBeenCalledTimes(8);
    if (minute === 15) expect(account).toHaveBeenCalledTimes(12);
    await vi.advanceTimersByTimeAsync(59_000);
    const { lines, ahead, later } = line.report();
    expect(lines.weight).toBeLessThanOrEqual(360);
    expect(lines.weight + ahead.weight + later.weight).toBeLessThanOrEqual(560);
    if (minute > 2 && minute < 10) expect(ahead.weight).toBeGreaterThan(50);
  }
  expect(read).toBe(346);
  clearInterval(look);
  line.close();
});

// Catches: copied accounts taking the room for almost every scan repair, including the benchmark needed by all markets.
it('gets Bitcoin first and repairs all lines beside continuous account history, within the same minute budgets', async () => {
  const line = new InfoLine(fetchImpl, Date.now);
  const ignore = () => undefined;
  const read: string[] = [];
  // Keep the account reader going a piece at a time while the scan queues behind it.
  const history = async () => {
    for (;;) await line.room(104, 'follow');
  };
  void history().catch(ignore);
  await vi.advanceTimersByTimeAsync(1_000);
  for (let n = 0; n < 346; n += 1) {
    const coin = n === 345 ? 'BTC' : 'M' + n;
    const ask = {
      type: 'candleSnapshot' as const,
      coin,
      interval: '1m',
      startMs: Date.now() - 1_800_000,
      endMs: Date.now(),
      toNow: true as const,
    };
    void line.ask(ask, 'lines').answer.then(() => read.push(coin), ignore);
  }
  const first = line.report();
  expect(first.follow.weight).toBeGreaterThan(300);
  for (let minute = 1; minute <= 29; minute += 1) {
    await vi.advanceTimersByTimeAsync(60_000);
    const { follow, lines } = line.report();
    expect(follow.weight).toBeGreaterThanOrEqual(208);
    expect(lines.weight).toBeLessThanOrEqual(360);
    expect(follow.weight + lines.weight).toBeLessThanOrEqual(880);
    if (minute === 2) expect(read[0]).toBe('BTC');
  }
  expect(read).toHaveLength(346);
  line.close();
});
