/** Margin that goes in by itself, against a pretend service that can lose a question, lose its answer, or refuse. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Refused, Reviewed } from '../../plug';
import { createTopUps, topUpOf, type TopUpView, type TradeNow } from './top-ups';

const OWNER = '0x00000000000000000000000000000000000000a1';
const MARKET = 'ETH-PERP';
const lost = { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };
type Fault = 'lost before' | 'lost after' | 'refused' | 'still on';
type Setting = NonNullable<TopUpView['setting']>;

function world(locks?: Pick<LockManager, 'request'>) {
  const state = {
    /** Longs 2 at 100: 40 behind it, and 10 lost so far. It is closed by force at 82. */
    trade: {
      base: 'ETH',
      side: 'long' as 'long' | 'short',
      size: '2',
      mark: '95',
      margin: '40',
      result: '-10',
      free: '500',
      stop: null as string | null,
    },
    setting: null as Setting | null,
    allowed: true as boolean | null,
    approved: true,
    owner: OWNER as string | null,
    onRead: null as (() => void) | null,
    faults: [] as (Fault | null)[],
    /** How often it was really switched on or off. */
    asked: [] as string[],
    allow: 0,
  };
  const view = (): TopUpView => ({
    position: null,
    permission: { approved: state.approved },
    setting: state.setting && { ...state.setting },
    topUps: [],
  });
  const through = async (act: () => void) => {
    const fault = state.faults.shift() ?? null;
    if (fault === 'lost before') return lost;
    if (fault === 'refused')
      return {
        ok: false as const,
        reason: 'error' as const,
        status: 409,
        code: 'trade.auto_top_up_no_position',
        message: 'no isolated position',
      };
    if (fault !== 'still on') act();
    return fault === 'lost after' ? lost : { ok: true as const, data: view() };
  };
  const now = (): TradeNow => ({
    ...state.trade,
    step: () => '0.1',
    // Each dollar more moves it by half a dollar, because two are open.
    endWith: (more) => String(82 - Number(more) / 2),
    set: topUpOf(view()),
    allowed: state.allowed,
  });
  const tops = createTopUps({
    calls: () => ({
      get: () => through(() => undefined),
      set: (_owner, _market, { at, each, most }) => {
        state.asked.push(`on ${at} ${each} ${most}`);
        return through(() => {
          state.setting = {
            on: true,
            triggerLevel: at,
            amountEach: each,
            cap: most,
            added: state.setting?.on ? state.setting.added : '0',
            room: most,
            armed: true,
            stopped: null,
          };
        });
      },
      off: () => {
        state.asked.push('off');
        return through(() => void (state.setting &&= { ...state.setting, on: false }));
      },
    }),
    acting: () => ({ owner: state.owner }) as never,
    glance: now,
    fresh: async () => {
      state.onRead?.();
      return now();
    },
    standing: () => ({ equity: '1000', free: '500', marginUsed: '40' }),
    allow: () => ({ words: 'Allow it first.', next: { words: 'Allow stops', start: async () => void (state.allow += 1) } }),
    locks: locks ?? { request: (async (_name: string, _how: object, run: (lock: object) => unknown) => run({})) as never },
    pause: async () => undefined,
  });
  return { state, tops };
}
let w: ReturnType<typeof world>;
beforeEach(() => void (w = world()));

const on = (at: string, each: string, most: string): Draft => ({ do: 'top up', market: MARKET, set: { at, each, most } });
const off: Draft = { do: 'top up', market: MARKET, set: 'off' };
const review = async (draft: Draft): Promise<Reviewed> => {
  const one = await w.tops.review(draft);
  if ('refused' in one) throw new Error(one.words);
  return one;
};
const press = async (draft: Draft): Promise<Outcome> => w.tops.send(await review(draft));
const no = async (draft: Draft): Promise<string> => ((await w.tops.review(draft)) as Refused).words;

describe('what somebody agrees to', () => {
  it('says when it starts, how much goes in, and where the exchange closes it then', async () => {
    const { words, preview } = await review(on('16', '20', '70'));
    // 30 is left at 95. Two are open, so 16 is left once it fell by 7.
    expect(preview.topUp).toEqual({ left: '30', free: '500', starts: '88', times: 3, ends: { now: '82', once: '72', all: '52' } });
    expect(words).toContain('Each time no more than $16.00 is left in your ETH long, $20.00 of your free money goes into it.');
    expect(words).toContain('At most 3 times, $60.00 in all.');
  });
  it('counts a short the other way round, and never names a price at which it wouldn’t start yet', async () => {
    Object.assign(w.state.trade, { side: 'short', mark: '100.05', result: '-10' });
    expect(w.tops.preview(on('16', '20', '20')).topUp?.starts).toBe('107.1');
    Object.assign(w.state.trade, { side: 'long' });
    expect(w.tops.preview(on('16', '20', '20')).topUp?.starts).toBe('93');
  });
  it('says when a stop closes the trade before anything is added', async () => {
    w.state.trade.stop = '90';
    expect((await review(on('16', '20', '60'))).preview.problems).toEqual([
      { field: 'price', words: 'Your stop at 90 comes first, before anything is added.', weight: 'warns' },
    ]);
    w.state.trade.stop = '87';
    expect((await review(on('16', '20', '60'))).preview.problems).toEqual([]);
  });
  it('refuses what could never help, or would start at once', async () => {
    expect(await no(on('30', '20', '60'))).toMatch(/has \$30\.00 left now/);
    // At 82, where it is closed by force, 4 is left.
    expect(await no(on('4', '20', '60'))).toMatch(/Too late.*about \$4\.00 is left/);
    expect(await no(on('16', '20', '19.99'))).toMatch(/at least one time: \$20\.00/);
    expect(await no(on('16', '500.01', '600'))).toMatch(/You have \$500\.00 free/);
    expect(await no(on('16', '0.0000001', '60'))).toMatch(/at most 6 digits/);
    expect(await no(off)).toMatch(/Nothing tops your ETH long up/);
    expect(w.state.asked).toEqual([]);
  });
  it('asks for the permission first, and sends nothing without it', async () => {
    w.state.allowed = false;
    const one = (await w.tops.review(on('16', '20', '60'))) as Refused;
    expect(one).toMatchObject({ words: 'Allow it first.', next: { words: 'Allow stops' } });
    expect(w.state.asked).toEqual([]);
  });
});

describe('what goes out', () => {
  // Catches: a browser throwing before the lock promise exists leaves a review stuck. The service failure cases all have a lock.
  it('settles a rejected market lock once and sends nothing', async () => {
    w = world({
      request() {
        throw new Error('Market lock unavailable');
      },
    });
    const one = await review(on('16', '20', '60'));
    const first = w.tops.send(one);
    expect(w.tops.send(one)).toBe(first);
    await expect(first).resolves.toMatchObject({ result: 'refused', code: 'next.failed' });
    expect(w.state.asked).toEqual([]);
  });
  it('is exactly what the review said, once, however often it is pressed', async () => {
    const one = await review(on('16', '20', '60'));
    const quit = new AbortController();
    const [a, b] = await Promise.all([w.tops.send(one, { stop: quit.signal, left: () => quit.abort() }), w.tops.send(one)]);
    expect([a.result, b.result]).toEqual(['accepted', 'accepted']);
    expect(w.state.asked).toEqual(['on 16 20 60']);
    expect(w.state.setting).toMatchObject({ on: true, triggerLevel: '16', amountEach: '20', cap: '60' });
  });
  it('is the same setting after a lost question or a lost answer', async () => {
    for (const fault of ['lost before', 'lost after'] as const) {
      w = world();
      // The first reply is the look before it leaves nothing out: only `set` and what follows can be lost.
      w.state.faults = [fault];
      expect((await press(on('16', '20', '60'))).result).toBe('accepted');
      expect(w.state.setting).toMatchObject({ on: true, triggerLevel: '16', amountEach: '20', cap: '60', added: '0' });
    }
  });
  it('says that it isn’t known when no answer ever comes', async () => {
    w.state.faults = Array(12).fill('lost before');
    const answer = await press(on('16', '20', '60'));
    expect(answer).toMatchObject({ result: 'unanswered', words: expect.stringContaining('don’t count on it') });
    expect(w.state.setting).toBeNull();
  });
  it('believes what our service has written down over a refusal that came after a lost answer', async () => {
    w.state.faults = ['lost after', 'refused'];
    expect((await press(on('16', '20', '60'))).result).toBe('accepted');
  });
  it('says no in the words of our service', async () => {
    w.state.faults = ['refused'];
    expect(await press(on('16', '20', '60'))).toMatchObject({ result: 'refused', words: 'No isolated position.' });
  });
  it('never leaves one standing that nobody would carry out', async () => {
    w.state.approved = false;
    expect(await press(on('16', '20', '60'))).toMatchObject({ result: 'refused', words: 'Allow it first. Nothing is switched on.' });
    expect(w.state.setting?.on).toBe(false);
  });
  // Catches: setting it succeeded but switching it back off failed. A refusal of the second step says nothing about the first.
  it.each(['refused', 'still on'] as const)('warns when switching back off left the setting uncertain (%s)', async (fault) => {
    w.state.approved = false;
    w.state.faults = [null, fault];
    const one = await review(on('16', '20', '60'));
    const sent = await w.tops.send(one);
    expect(sent).toMatchObject({
      result: 'unanswered',
      words: expect.stringContaining('may still be on. Nothing is added until you give permission.'),
    });
    expect(await w.tops.send(one)).toEqual(sent);
    expect(w.state.setting?.on).toBe(true);
    expect(w.state.asked).toEqual(['on 16 20 60', 'off']);
  });
  it('sends nothing when the trade, the top-up or the wallet changed since the review', async () => {
    const changes: (() => void)[] = [
      () => void (w.state.trade.side = 'short'),
      () => void (w.state.trade.result = '-25'),
      () =>
        void (w.state.setting = {
          on: true,
          triggerLevel: '9',
          amountEach: '1',
          cap: '2',
          added: '0',
          room: '2',
          armed: true,
          stopped: null,
        }),
      () => void (w.state.owner = '0x00000000000000000000000000000000000000b2'),
    ];
    for (const change of changes) {
      w = world();
      const one = await review(on('16', '20', '60'));
      change();
      expect((await w.tops.send(one)).result).toBe('refused');
      expect(w.state.asked).toEqual([]);
    }
  });
  // Catches: the wallet or review can change while the last read is in flight, after the market lock is taken.
  it.each(['next.other_wallet', 'next.review_old', 'next.stopped'])(
    'stops before handing off a top-up when the last read ends with %s',
    async (code) => {
      const one = await review(on('16', '20', '60'));
      const clock = vi.spyOn(Date, 'now');
      const quit = new AbortController();
      const left = vi.fn();
      w.state.onRead = () => {
        if (code === 'next.other_wallet') w.state.owner = null;
        else if (code === 'next.review_old') clock.mockReturnValue(one.until);
        else quit.abort();
      };
      try {
        const result = await w.tops.send(one, { stop: quit.signal, left });
        expect(result).toMatchObject({ result: 'refused', code, words: expect.stringContaining('Nothing was sent.') });
        expect(left).not.toHaveBeenCalled();
        expect(w.state.asked).toEqual([]);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it('switches off, and says what stays in the trade', async () => {
    await press(on('16', '20', '60'));
    w.state.setting!.added = '20';
    const one = await review(off);
    expect(one.words).toBe('Nothing goes into your ETH long by itself any more. The $20.00 it added stay in the trade.');
    w.state.faults = ['lost after'];
    expect((await w.tops.send(one)).result).toBe('accepted');
    expect(w.state.setting?.on).toBe(false);
  });
});

it('tells what stands, and what is only on its way', () => {
  const setting: Setting = {
    on: true,
    triggerLevel: '16.0',
    amountEach: '20',
    cap: '60',
    added: '20',
    room: '40',
    armed: false,
    stopped: null,
  };
  const add = {
    sequence: 1,
    changeKey: 'k',
    amount: '20',
    marginAt: '16',
    state: 'added' as const,
    refusal: null,
    at: '2026-12-25T00:00:00.000Z',
  };
  const is = (more: Partial<Setting>, state: 'sending' | 'added' | 'refused' = 'added') =>
    topUpOf({ setting: { ...setting, ...more }, topUps: [{ ...add, state }] })?.is;
  expect(topUpOf({ setting: { ...setting, on: false }, topUps: [add] })).toBeNull();
  expect(topUpOf({ setting, topUps: [add] })).toMatchObject({ at: '16', each: '20', most: '60', added: '20', is: 'waits' });
  expect([is({ armed: true }), is({ stopped: 'cap' }), is({}, 'sending'), is({ stopped: 'unsettled' })]).toEqual([
    'watches',
    'spent',
    'asks',
    'asks',
  ]);
});
