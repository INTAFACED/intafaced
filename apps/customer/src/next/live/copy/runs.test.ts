import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { add, sub } from '../../base/dec.ts';
import type { RunsNow } from '../../plug/runs';
import { alone } from '../moves/sending/alone';
import { createRuns } from './runs';

/** Made up, like every account here. */
const ME = `0x${'a1'.repeat(20)}`;
const pass = (ms = 5_000) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Our service as every window meets it: a press counts only for the account and the number of additions that it names. */
function service() {
  const fresh = (run: string, start: string) => ({
    run,
    startedAt: '2026-12-24T12:00:00.000Z',
    start,
    added: '0',
    worth: start as string | null,
    made: '0' as string | null,
    coins: [],
    open: 0,
  });
  let [now, kept, nth, turn] = [fresh('1', '10000'), [] as (ReturnType<typeof fresh> & { keptAt: string })[], 0, 1];
  const [sent, state] = [[] as string[], { lose: 0, holds: null as string | null, moves: null as Promise<void> | null, unanswered: false }];
  const view = (refused: string | null = null) => ({
    stands: now.run,
    turn: `${now.run}-${turn}`,
    now,
    kept,
    least: '10000',
    most: '1000000',
    add: { nth, least: '100', most: '1000000' },
    holds: state.holds,
    refused,
  });
  const aside = () => kept.push({ ...now, keptAt: '2026-12-25T12:00:00.000Z' });
  const call = async ({ path }: { path: string }, input: Record<string, string | number>) => {
    if (path !== 'practiceRuns.get') sent.push(path);
    const same = input['turn'] === `${now.run}-${turn}`;
    if (path === 'practiceRuns.add' && same && input['nth'] === nth) {
      nth += 1;
      now = { ...now, added: add(now.added, String(input['dollars'])), worth: add(now.worth!, String(input['dollars'])) };
    } else if (path === 'practiceRuns.start' && same) {
      if (state.holds) return { ok: true, data: view(state.holds) };
      aside();
      [now, nth, turn] = [fresh(String(kept.length + 1), String(input['start'])), 0, turn + 1];
    } else if (path === 'practiceRuns.back' && same) {
      const one = kept.find(({ run }) => run === input['run'])!;
      kept = kept.filter((each) => each !== one);
      aside();
      const { keptAt: _at, ...back } = one;
      [now, turn] = [back, turn + 1];
    }
    // it happened, and the answer is lost on its way
    if (path !== 'practiceRuns.get' && state.lose-- > 0) return { ok: false, reason: 'unreachable', message: '' };
    return { ok: true, data: view() };
  };
  /** Another tab holds the lock until `moves` is over. */
  const locks = {
    async request(_name: string, { signal }: { signal: AbortSignal }, work: (lock: object) => Promise<unknown>) {
      const over = new Promise((_, stop) => signal.addEventListener('abort', () => stop(new DOMException('waited', 'AbortError'))));
      await Promise.race([state.moves, over]);
      return work({});
    },
  };
  const page = () => {
    const [changed, came] = [vi.fn(), vi.fn()];
    const part = createRuns({
      api: () => ({ call }) as never,
      owner: { read: () => ({ address: ME, unknown: false }), watch: () => () => undefined },
      changed,
      came,
      alone: (owner, work) => alone(locks as never, owner, work, true),
      unanswered: () => state.unanswered,
    });
    const stop = part.now.watch(() => undefined);
    const now = (): RunsNow => {
      const one = part.now.read();
      if (!('value' in one) || !one.value) throw new Error('nothing is known');
      return one.value;
    };
    return { part, now, changed, came, stop };
  };
  return { page, sent, state };
}

// Catches: dollars that come twice because an answer was lost or a second window pressed too, and a window that calls another one's dollars its own.
it('adds dollars once, through a lost answer, a double press and a second window', async () => {
  const { page, sent, state } = service();
  const [one, two] = [page(), page()];
  await pass(0);
  state.lose = 2;
  const first = one.part.add('5000');
  expect(await one.part.add('5000')).toEqual({ result: 'refused', words: 'Your last press is still on its way.' });
  const other = two.part.add('7000');
  await pass(3_000);
  expect(await first).toEqual({ result: 'done', words: '$5,000.00 added. Your trades and orders are as they were.' });
  expect(await other).toMatchObject({ result: 'refused', words: expect.stringContaining('this press added none') });
  await pass();
  for (const each of [one, two]) {
    expect(each.now()).toMatchObject({ now: { id: '1', start: '10000', added: '5000', worth: '15000' }, aside: [] });
    // the money is read again, and nothing that stood there ends
    expect(each.came).toHaveBeenCalledTimes(1);
    expect(each.changed).not.toHaveBeenCalled();
  }
  expect(sent.filter((path) => path === 'practiceRuns.add').length).toBeGreaterThan(2);
  const more = two.part.add('7000');
  await pass(0);
  expect(await more).toMatchObject({ result: 'done' });
  expect(sub(two.now().now.added, '12000')).toBe('0');
  for (const each of [one, two]) each.stop();
});

// Catches: two fresh starts from two windows, an account from before that is gone, or one that comes back as another.
it('begins again once, keeps the account from before, and brings it back', async () => {
  const { page, state } = service();
  const [one, two] = [page(), page()];
  await pass(0);
  state.holds = 'still_open';
  await pass();
  expect(one.now().holds).toContain('Close open positions');
  expect(await one.part.begin('10000')).toMatchObject({ result: 'refused', words: expect.stringContaining('Close open positions') });
  state.holds = null;
  await pass();
  const [mine, other] = [one.part.begin('25000'), two.part.begin('50000')];
  await pass(0);
  expect(await mine).toEqual({
    result: 'done',
    words: 'You begin again with $25,000.00. Your account from before is put aside, with everything on it.',
  });
  expect(await other).toMatchObject({ result: 'refused', words: expect.stringContaining('changed in another window') });
  await pass();
  for (const each of [one, two]) {
    expect(each.now()).toMatchObject({ now: { id: '2', start: '25000' }, aside: [{ id: '1', worth: '10000' }] });
    expect(each.changed).toHaveBeenCalledTimes(1);
  }
  const back = one.part.back('1');
  await pass(0);
  expect(await back).toEqual({ result: 'done', words: 'That account is back, as you left it.' });
  expect(one.now()).toMatchObject({ now: { id: '1', start: '10000', worth: '10000' }, aside: [{ id: '2' }] });
  for (const each of [one, two]) each.stop();
});

// Catches: a deposit that another tab has just handed to the wallet for this account, and that lands on the one which took its place.
it('waits for a deposit in another tab before it leaves an account, and adds dollars all the same', async () => {
  const { page, sent, state } = service();
  const one = page();
  await pass(0);
  let done = () => undefined as void;
  state.moves = new Promise((end) => (done = end));
  const held = one.part.begin('25000');
  await pass(6_000);
  expect(await held).toEqual({ result: 'refused', words: expect.stringContaining('A transfer to or from this account is pending') });
  const waits = one.part.begin('25000');
  await pass(1_000);
  expect(sent).toEqual([]);
  // the wallet never said whether it went out
  state.unanswered = true;
  done();
  await pass(0);
  expect(await waits).toEqual({ result: 'refused', words: expect.stringContaining('Your last deposit is still unconfirmed') });
  expect(sent).toEqual([]);
  const more = one.part.add('5000');
  await pass(0);
  expect(await more).toMatchObject({ result: 'done' });
  state.unanswered = false;
  const now = one.part.begin('25000');
  await pass(0);
  expect(await now).toMatchObject({ result: 'done' });
  one.stop();
});

// Catches: a press that says it failed, while it may have worked.
it('says that nobody knows, when our service never answers', async () => {
  const { page, state } = service();
  const one = page();
  await pass(0);
  state.lose = Infinity;
  const never = one.part.add('5000');
  await pass(60_000);
  expect(await never).toMatchObject({ result: 'unanswered', words: expect.stringContaining('we don’t know') });
  state.lose = 0;
  await pass();
  expect(one.now().now.added).toBe('5000');
  one.stop();
});
