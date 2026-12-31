import { describe, expect, it } from 'vitest';
import type { Known } from '../../../plug.ts';
import type { Payee } from '../../../plug/pay.ts';
import type { AssistantJob } from '../../../plug/person.ts';
import { isThem, preparedOf } from '../pay/prepared.ts';
import { lineFor } from './connect.tsx';
import { whatOf, type Room } from './room.tsx';
import { behind, firstOf, lineOf, ruleOf } from './state.ts';

const NOW = Date.parse('2026-12-31T08:00:00Z'),
  ID = '52a39e5e-45f0-4a08-84d3-184d43e12345',
  idea = {
    tool: 'test',
    market: 'SOL',
    rule: 'ema_cross',
    interval: '1h',
    fast: 20,
    slow: 50,
    stopPercent: '2',
    days: 90,
    money: '500',
    order: '50',
  } as unknown as AssistantJob['proposals'][number],
  run = {
    tool: 'prepare_run',
    maxOpen: '100',
    maxLeverage: 2,
    dailyLoss: '10',
    totalLoss: '25',
    ordersPerMinute: 4,
    until: '2027-01-07T08:00:00Z',
  } as unknown as AssistantJob['proposals'][number],
  pays = { tool: 'prepare_payment', handle: 'maya', amount: '8', asset: 'USDC' } as unknown as AssistantJob['proposals'][number],
  job = (more: Partial<AssistantJob> = {}): AssistantJob =>
    ({ id: ID, state: 'open', until: '2026-12-31T12:00:00Z', proposals: [], ...more }) as AssistantJob;

describe('the room of your AI', () => {
  it('starts the saved file with the line each program wants', () => {
    const file = 'intafaced-1a2b.mjs';
    expect(lineFor('claude', file)).toMatch(/^claude mcp add --transport stdio intafaced-1a2b -- node /);
    expect(lineFor('chatgpt', file)).toMatch(/^codex mcp add intafaced-1a2b -- node /);
    for (const by of ['claude', 'chatgpt', 'other'] as const) expect(lineFor(by, file)).toContain(file);
  });
  // Catches: "nothing is open" or "trades by itself" where nobody could say.
  it('never says of a run what isn’t known', () => {
    const one = job({ proposals: [idea, run] });
    expect(lineOf(one, 'unknown', NOW)).toBe('Whether it trades can’t be read');
    expect(lineOf(one, 'open', NOW)).toBe('Stopped, and a trade is still open');
    expect(lineOf(one, 'not_started', NOW)).toBe('Asks to trade by itself');
    expect(lineOf(job({ proposals: [run], until: '2026-12-31T07:59:59Z' }), 'not_started', NOW)).toBe('Its time is over');
  });
  it('puts a trade that is still open before anything new', () => {
    const left = job({ id: 'left', state: 'ended' }),
      fresh = job({ id: 'fresh', proposals: [idea] }),
      done = job({ id: 'done', state: 'ended' }),
      runs = { left: 'open', fresh: 'not_started', done: 'closed' } as const,
      of = (one: AssistantJob) => runs[one.id as keyof typeof runs];
    expect(firstOf([fresh, done, left], of, NOW)?.id).toBe('left');
    expect(firstOf([done, fresh], of, NOW)?.id).toBe('fresh');
    expect(firstOf([done], of, NOW)).toBeUndefined();
  });
  it('counts the steps that are behind it, and says its rule as it is', () => {
    expect(behind({ first: false, last: false }, 'not_started')).toBe(1);
    expect(behind({ first: true, last: true }, 'not_started')).toBe(3);
    expect(behind({ first: true, last: false }, 'running')).toBe(4);
    expect(ruleOf(idea as never)[0]).toEqual(['Buys SOL', 'when the 20 EMA crosses above the 50']);
  });
  // Catches: a button that lets it trade where the service has not opened that.
  it('offers the start only where the service lets something start', () => {
    const one = job({ proposals: [idea, run] }),
      room = (canStart: boolean): Room =>
        ({ now: NOW, canStart, run: 'not_started', entry: null, alone: { runs: { is: 'known', value: [] } } }) as unknown as Room;
    expect(whatOf(room(false), one, 'test-1')).toMatchObject({ asks: false, shut: true });
    expect(whatOf(room(true), one, 'test-1')).toMatchObject({ asks: true, shut: false });
    expect(whatOf(room(true), one, '')).toMatchObject({ asks: false });
  });
});

describe('a payment it wrote down, opened in Pay', () => {
  const known = (one: AssistantJob): Known<{ jobs: AssistantJob[] }> => ({ is: 'known', value: { jobs: [one] } }) as never,
    asked = job({ proposals: [pays] });
  it('opens as the review of exactly that', () => {
    expect(preparedOf(ID, known(asked), [], NOW)).toMatchObject({ is: 'opens', of: { handle: 'maya', amount: '8' } });
  });
  // Catches: a second payment for one that went already, also after its connection has ended or can't be read.
  it('shows one that went, and never opens a second', () => {
    for (const inbox of [known(asked), known(job({ state: 'ended', proposals: [pays] })), { is: 'unknown' } as never])
      expect(preparedOf(ID, inbox, [{ id: ID }], NOW)).toEqual({ is: 'went' });
    // What went isn't read yet: nothing opens before it is.
    expect(preparedOf(ID, known(asked), null, NOW)).toEqual({ is: 'wait' });
  });
  it('says why it doesn’t open, and takes nothing unread for gone', () => {
    const why = (inbox: Parameters<typeof preparedOf>[1]) => {
      const it = preparedOf(ID, inbox, [], NOW);
      return it.is === 'no' ? it.words : it.is;
    };
    expect(why({ is: 'unknown' } as never)).toContain('can’t be read right now');
    expect(why({ is: 'loading' })).toBe('wait');
    expect(why(known(job({ state: 'ended', proposals: [pays] })))).toContain('has ended');
    expect(why(known(job({ until: '2026-12-31T07:00:00Z', proposals: [pays] })))).toContain('has ended');
    expect(why(known(job({ proposals: [idea] })))).toContain('didn’t write down this payment');
    expect(why(known(job({ proposals: [{ ...pays, membership: { code: 'x' } } as never] })))).toContain('for a group');
  });
  // Catches: the name went to somebody else since, and the payment opens for them.
  it('opens only for the very person whose name it wrote down', () => {
    const maya: Payee = { handle: 'maya', was: null, lastPaid: null };
    expect(isThem(maya, 'Maya')).toBe(true);
    for (const other of [
      null,
      { refused: 'x' } as never,
      { ...maya, handle: 'mayo' },
      { ...maya, other: true as const },
      { ...maya, was: 'mia' },
    ])
      expect(isThem(other, 'maya')).toBe(false);
  });
});
