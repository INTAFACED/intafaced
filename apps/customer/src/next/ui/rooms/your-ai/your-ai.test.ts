import { describe, expect, it } from 'vitest';
import type { Known } from '../../../plug.ts';
import type { Payee } from '../../../plug/pay.ts';
import type { AloneRun } from '../../../plug/alone.ts';
import type { LabResult } from '../../../plug/lab.ts';
import type { AssistantJob, AssistantProposal } from '../../../plug/person.ts';
import { isThem, preparedOf } from '../pay/prepared.ts';
import { askFor, commandOf } from './connect.tsx';
import { isOld, runNow, whatOf } from './room.tsx';
import { backOf, behind, firstOf, seenOf, ideaOf, lineOf, ruleOf } from './state.ts';

const NOW = Date.parse('2026-12-31T08:00:00Z'),
  ID = '52a39e5e-45f0-4a08-84d3-184d43e12345',
  idea: AssistantProposal = {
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
  },
  run: AssistantProposal = {
    tool: 'prepare_run',
    maxOpen: '100',
    maxLeverage: '2',
    dailyLoss: '10',
    totalLoss: '25',
    ordersPerMinute: 4,
    until: '2027-01-07T08:00:00Z',
  },
  pays: AssistantProposal = { tool: 'prepare_payment', handle: 'maya', amount: '8', asset: 'USDC' },
  forGroup: AssistantProposal = { ...pays, membership: { code: 'abcdefghijklmn', every: 'month', freeDays: 7, chat: 'telegram' } },
  job = (more: Partial<AssistantJob> = {}): AssistantJob => ({
    id: ID,
    pairing: 'x'.repeat(43),
    state: 'open',
    until: '2026-12-31T12:00:00Z',
    proposals: [],
    ...more,
  });

describe('the room of your AI', () => {
  // Catches: an assistant that sets up another file than the one that was just saved, or shows no words to compare.
  it('tells an assistant how to start the very file that was saved', () => {
    const words = askFor('intafaced-1a2b.mjs');
    expect(words).toContain(`called intafaced-1a2b `);
    expect(words).toContain(commandOf('intafaced-1a2b.mjs'));
    expect(words).toContain('all six');
  });
  // Catches: "nothing is open" or "trades by itself" where nobody could say.
  it('never says of a run what isn’t known', () => {
    const one = job({ proposals: [idea, run] });
    expect(lineOf(one, 'unknown', NOW)).toBe('Whether it trades can’t be read');
    expect(lineOf(one, 'open', NOW)).toBe('Stopped, and a trade is still open');
    expect(lineOf(one, 'not_started', NOW)).toBe('Asks to trade by itself');
    expect(lineOf(job({ proposals: [run], until: '2026-12-31T07:59:59Z' }), 'not_started', NOW)).toBe('Its time is over');
  });
  it('says that a start which ended before it traded is over, and where its money is', () => {
    const one = job({ state: 'ended' });
    expect(lineOf(one, 'never', NOW, '0')).toBe('Over. It never traded and holds no money');
    expect(lineOf(one, 'never', NOW, '100')).toBe('Over. It never traded, and $100.00 is still in its account');
    expect(lineOf(one, 'never', NOW, '99.628866')).toBe('Over. It never traded, and $99.62 is still in its account');
    expect(lineOf(one, 'never', NOW, '0.008866')).toBe('Over. It never traded and holds less than a cent');
    // What lies there can't be read, so nothing is said of it.
    expect(lineOf(one, 'never', NOW, null)).toBe('Over. It never traded');
    // Catches: "holds no money" while the money they signed for is still on its way there.
    expect(lineOf(one, 'never', NOW, '0', { arrives: 'money', permission: false })).toBe(
      'Taken back, and what you signed has no answer yet',
    );
    // Catches: the same while the permission they gave it still stands at the exchange, or while nobody can say whether it does.
    const says = (worth: string, permission: boolean | null) => lineOf(one, 'never', NOW, worth, { arrives: null, permission });
    expect(says('0', true)).toBe('Over. It never traded, and the exchange still lists its permission');
    expect(says('100', true)).toBe(
      'Over. It never traded, and $100.00 is still in its account, and the exchange still lists its permission',
    );
    expect(says('0', null)).toBe('Over. It never traded');
    expect(behind({ first: true, last: true }, 'never')).toBe(3);
  });
  // Catches: "Whether it trades can't be read" over a fresh connection, which hid its test on 31 December.
  it('knows that nothing trades where nobody agreed to a run, and says unread where somebody did', () => {
    const unread = { is: 'unknown', why: 'x' } as const;
    expect(runNow(job({ proposals: [idea, run] }), unread, NOW)).toBe('not_started');
    for (const more of [{ reviewedTest: 't1' }, { ownerSawStart: true }]) expect(runNow(job(more), unread, NOW)).toBe('unknown');
  });
  // Catches: "can't be read" over a finished run that was read a second ago.
  it('calls a reading old by its age, and not because a run in it is unclear', () => {
    expect(isOld({ is: 'known', value: [], at: NOW - 4_000 }, NOW)).toBe(false);
    expect(isOld({ is: 'known', value: [], at: NOW - 16_000 }, NOW)).toBe(true);
    expect(isOld({ is: 'old', value: [], at: NOW - 4_000 }, NOW)).toBe(true);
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
  // Catches: "Connect your assistant" in the place of a run that goes on, and its stop gone with it, each time its reading was a few seconds old.
  it('keeps a run in front whose last reading is old, also after its assistant was disconnected', () => {
    const left = job({ id: 'left', state: 'ended', reviewedTest: 't' }),
      over = job({ id: 'over', state: 'ended', reviewedTest: 't' }),
      fresh = job({ id: 'fresh', proposals: [idea] }),
      list = [
        { id: 'left', state: 'running', holds: null, closing: false, leaving: false },
        { id: 'over', state: 'over', holds: [], closing: false, leaving: false },
      ] as Partial<AloneRun>[] as AloneRun[],
      of = (one: AssistantJob) => (one.id === 'fresh' ? 'not_started' : 'unknown');
    expect(firstOf([fresh, over, left], of, NOW, (one) => seenOf(one, list))?.id).toBe('left');
    expect(firstOf([over], of, NOW, (one) => seenOf(one, list))).toBeUndefined();
    // Without any list nobody can say that it stopped, so it isn't taken away either.
    expect(firstOf([left], of, NOW, (one) => seenOf(one, null))?.id).toBe('left');
  });
  it('counts the steps that are behind it, and says its rule as it is', () => {
    expect(behind({ first: false, last: false }, 'not_started')).toBe(1);
    expect(behind({ first: true, last: true }, 'not_started')).toBe(3);
    expect(behind({ first: true, last: false }, 'running')).toBe(4);
    expect(ruleOf(ideaOf(job({ proposals: [idea] }))!)[0]).toEqual(['Buys SOL', 'when the 20 EMA crosses above the 50']);
  });
  // Catches: a button that lets it trade where the service has not opened that.
  // Catches: a sum of the last days alone, under an average that counts the first ones. Whoever multiplies the two finds that they don't agree.
  it('names both parts of its test, each with its own days and trades', () => {
    const made = (net: string, trades: number, ended: 'end' | 'rule' = 'rule'): LabResult =>
      ({
        start: '500',
        net,
        gross: net,
        trades,
        costs: {},
        trust: null,
        list: (trades ? [{ ended }] : []) as Partial<LabResult['list'][number]>[] as LabResult['list'],
      }) as Partial<LabResult> as LabResult;
    expect(backOf({ days: 90 }, made('-15.82', 25), made('-1.62', 12))).toBe(
      'Its test. After costs this would have lost $1.62 in 12 trades on the last 27 days, and lost $15.82 in 25 trades on the first 63 days.',
    );
    expect(backOf({ days: 90 }, made('-15.82', 1), null)).toBe(
      'Its test. After costs this would have lost $15.82 in 1 trade on the first 63 days.',
    );
    expect(backOf({ days: 90 }, made('-15.82', 25), made('0', 0))).toBe(
      'Its test. It traded nothing on the last 27 days, and lost $15.82 in 25 trades on the first 63 days.',
    );
    // Catches: eleven trades in the sum and ten in the average, and nobody says which one is missing.
    expect(backOf({ days: 90 }, made('-3.89', 11, 'end'), null)).toBe(
      'Its test. After costs this would have lost $3.89 in 11 trades on the first 63 days. Counted here, but not in the average above: the trade that was still open at the end.',
    );
    expect(backOf({ days: 90 }, made('-3.89', 11, 'end'), made('-1', 4, 'end'))).toContain(
      'the two trades that were still open at the end.',
    );
  });
  it('offers the start only where the service lets something start', () => {
    const one = job({ proposals: [idea, run] }),
      room = (canStart: boolean) =>
        ({ now: NOW, canStart, run: 'not_started', entry: null, alone: { runs: { is: 'known', at: NOW, value: [] } } }) as const;
    expect(whatOf(room(false), one, 'test-1')).toMatchObject({ asks: false, shut: true });
    expect(whatOf(room(true), one, 'test-1')).toMatchObject({ asks: true, shut: false });
    expect(whatOf(room(true), one, '')).toMatchObject({ asks: false });
    // What trades already can't be read: it is said, and nothing can begin.
    const unread = { ...room(true), alone: { runs: { is: 'unknown', why: 'x' } } } as const;
    expect(whatOf(unread, one, 'test-1')).toMatchObject({ asks: false, shut: true });
  });
});

describe('a payment it wrote down, opened in Pay', () => {
  const known = (one: AssistantJob): Known<{ jobs: AssistantJob[] }> => ({ is: 'known', at: NOW, value: { jobs: [one] } }),
    asked = job({ proposals: [pays] }),
    UNREAD = { is: 'unknown', why: 'x' } as const;
  it('opens as the review of exactly that', () => {
    expect(preparedOf(ID, known(asked), [], NOW)).toMatchObject({ is: 'opens', of: { handle: 'maya', amount: '8' } });
  });
  // Catches: a second payment for one that went already, also after its connection has ended or can't be read.
  it('shows one that went, and never opens a second', () => {
    for (const inbox of [known(asked), known(job({ state: 'ended', proposals: [pays] })), UNREAD])
      expect(preparedOf(ID, inbox, [{ id: ID }], NOW)).toEqual({ is: 'went' });
    // What went isn't read yet: nothing opens before it is.
    expect(preparedOf(ID, known(asked), null, NOW)).toEqual({ is: 'wait' });
  });
  it('says why it doesn’t open, and takes nothing unread for gone', () => {
    const why = (inbox: Parameters<typeof preparedOf>[1]) => {
      const it = preparedOf(ID, inbox, [], NOW);
      return it.is === 'stays' ? it.words : it.is;
    };
    expect(why(UNREAD)).toContain('can’t be read right now');
    expect(why({ is: 'loading' })).toBe('wait');
    expect(why(known(job({ state: 'ended', proposals: [pays] })))).toContain('has ended');
    expect(why(known(job({ until: '2026-12-31T07:00:00Z', proposals: [pays] })))).toContain('has ended');
    expect(why(known(job({ proposals: [idea] })))).toContain('didn’t prepare this payment');
    expect(why(known(job({ proposals: [forGroup] })))).toContain('a group payment');
  });
  // Catches: the name went to somebody else since, and the payment opens for them.
  it('opens only for the very person whose name it wrote down', () => {
    const maya: Payee = { handle: 'maya', was: null, lastPaid: null };
    expect(isThem(maya, 'Maya')).toBe(true);
    for (const other of [
      null,
      { refused: 'x', words: 'x' },
      { ...maya, handle: 'mayo' },
      { ...maya, other: true as const },
      { ...maya, was: 'mia' },
    ])
      expect(isThem(other, 'maya')).toBe(false);
  });
});
