/** TEST figures. What goes on beside the account, and the verdict with it. */
import { expect, it } from 'vitest';
import type { Known } from '../plug';
import type { AloneRun } from '../plug/alone';
import type { AlsoRun } from '../plug/also';
import type { WalletOrder } from '../plug/from-wallet';
import type { PayItem } from '../plug/pay';
import type { Walk } from '../plug/waits';
import { alsoNow, alsoOf, alsoWords, bareIdea, staysBeside, walkBeside } from './also';
import { ideasMost } from './also-said';
import { ideasMoved } from './ideas-moved';
import { answerQuestion, sentence, type Question } from './command/questions';

const read = <T>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const run = (some: Partial<AloneRun> = {}): AloneRun =>
  ({
    id: 'r1',
    state: 'running',
    closing: false,
    leaving: false,
    holds: [],
    limits: { open: '500', times: '1', day: '10', total: '20' },
    made: { today: '0', total: '0', worth: '500', at: 1 },
    ...some,
  }) as AloneRun;
const most = (some: Partial<AloneRun>) => ideasMost(alsoOf({ runs: read([run(some)]) }));
const read0 = <T>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const GO: Walk = { is: 'go', words: 'You can go', line: 'Your stop loss is hit first.', fix: null };

// Catches: "your trades can lose about $31" while an idea beside them may lose $10 more today (30 Dec 2026).
it('says what an idea can still lose before it stops itself, and never less than it can', () => {
  expect(most({})).toBe('10');
  expect(most({ made: { today: '-4', total: '-4', worth: '496', at: 1 } })).toBe('6');
  // Catches: "can lose about $10" of one that won $7 today: it stops itself at $10 below where the day began, so $17 from now (31 Dec 2026).
  expect(most({ made: { today: '7', total: '7', worth: '507', at: 1 } })).toBe('17');
  // The limit for all of it can be the nearer one.
  expect(most({ made: { today: '0', total: '-17', worth: '483', at: 1 } })).toBe('3');
  expect(most({ made: { today: '-12', total: '-12', worth: '488', at: 1 } })).toBe('0');
  // Nobody knows what it won, so nobody knows how much of that can go.
  expect(most({ made: null })).toBe(null);
});
it('counts one that is over by its stop, and says nothing where nothing protects what it holds', () => {
  const held = { side: 'long', size: '1', coin: 'TEST', stop: { at: '9', loss: '2.5' } } as const;
  expect(most({ state: 'over', holds: [held] })).toBe('2.5');
  expect(most({ state: 'over', holds: [held, { ...held, stop: null }] })).toBe(null);
  expect(most({ state: 'over', closing: true, holds: null })).toBe(null);
  expect(alsoOf({ runs: read([run({ state: 'over' }), run({ state: 'waiting' })]) }).ideas).toEqual([]);
});
it('names what goes on by itself, and what could not be read', () => {
  const all = alsoOf({
    runs: read([run()]),
    orders: read([
      { id: 'o', state: 'waits' },
      { id: 'p', state: 'traded' },
    ] as WalletOrder[]),
    pays: read([
      { id: 'a', kind: 'repeat', way: 'out', state: 'runs', final: false },
      { id: 'b', kind: 'repeat', way: 'in', state: 'runs', final: false },
    ] as PayItem[]),
  });
  expect(alsoWords(all)).toBe('Your idea, an order from your wallet and a repeated payment go on by themselves.');
  expect(alsoWords(alsoOf({ runs: read([run()]) }))).toBe('Your idea goes on by itself.');
  expect(alsoWords(alsoOf({ runs: read([]), orders: { is: 'unknown', why: '' } }))).toBe(
    'Your orders from your wallet can’t be read right now.',
  );
  expect(alsoWords(alsoOf({}))).toBe('');
});
// Catches: "Your idea goes on by itself." after Freeze everything, while its trade waited for the wallet (beta, 31 Dec 2026).
it('says of a stopped idea what is still open, and never that it goes on', () => {
  const held = { side: 'long', size: '1', coin: 'TEST', stop: { at: '9', loss: '2.5' } } as const;
  const over = { state: 'over', holds: [held] } as const;
  const words = (...some: Partial<AloneRun>[]) => alsoWords(alsoOf({ runs: read(some.map(run)) }));
  const ended = { until: 1, over: true, renews: true };
  expect(words({ ...over, needsThem: true })).toBe('Your idea is stopped, and only your wallet can close its open trade.');
  expect(words(over)).toBe('Your idea is stopped, and its trade is still open.');
  expect(words({ ...over, closing: true })).toBe('Your idea is stopped, and still closes what it holds.');
  // An order that has no answer may still open something, so that comes before what it holds.
  expect(words({ ...over, leaving: true, needsThem: true })).toBe('Your idea is stopped, and its last order has no answer yet.');
  expect(words({ holds: [held], permission: ended })).toBe('Your idea opens nothing until you let it go on.');
  expect(words({ permission: { ...ended, over: false } })).toBe('Your idea goes on by itself.');
  expect(words({}, { ...over, needsThem: true })).toBe(
    'One of your ideas goes on by itself. One of your ideas is stopped, and only your wallet can close its open trade.',
  );
  expect(words({ ...over, needsThem: true }, { ...over, needsThem: true })).toBe(
    '2 of your ideas are stopped, and only your wallet can close their open trades.',
  );
  expect(words({ state: 'over' })).toBe('');
});
it('counts one whose permission ended by its stop, because it can’t stop itself', () => {
  const permission = { until: 1, over: true, renews: true };
  const held = { side: 'long', size: '1', coin: 'TEST', stop: { at: '9', loss: '12.5' } } as const;
  expect(most({ permission, holds: [held] })).toBe('12.5');
  expect(most({ permission, holds: [{ ...held, stop: null }] })).toBe(null);
  // Catches: "can lose about $10" of one whose stop lies $12.50 away: its limit closes it only while our service reaches the exchange.
  expect(most({ permission: { ...permission, over: false }, holds: [held] })).toBe('12.5');
  expect(most({ holds: [{ ...held, stop: { at: '9', loss: '4' } }] })).toBe('10');
  // What nothing protects, and what nobody can read, has no most, also while it trades.
  expect(most({ holds: [held, { ...held, stop: null }] })).toBe(null);
  expect(most({ holds: null })).toBe(null);
});
/** A trader they copy trades by itself as well, and is no idea of theirs. */
const copy = (some: Partial<AloneRun> = {}): AlsoRun => ({ ...run({ id: 'c1', ...some }), coin: null, what: 'copy' });
// Catches: "Nothing goes on" and "You can go" beside a copied trader that trades, or one that is called an idea of theirs.
it('names a copied trader for what it is, with what it can lose, what it holds bare and what is unread', () => {
  const words = (...runs: AlsoRun[]) => alsoWords(alsoOf({ runs: read(runs) }));
  expect(words(copy())).toBe('Your copied trader goes on by itself.');
  expect(words(run(), copy(), copy())).toBe('Your idea and 2 of your copied traders go on by themselves.');
  // One that is stopped is said apart, each by its own name.
  const over = { state: 'over', holds: [{ side: 'long', size: '1', coin: 'TEST', stop: { at: '9', loss: '2.5' } }] } as const;
  expect(words(run(), copy({ ...over, needsThem: true }))).toBe(
    'Your idea goes on by itself. Your copied trader is stopped, and only your wallet can close its open trade.',
  );
  expect(words(copy(), copy(over), run({ ...over }))).toBe(
    'One of your copied traders goes on by itself. Your idea is stopped, and its trade is still open. One of your copied traders is stopped, and its trade is still open.',
  );
  expect(ideasMost(alsoOf({ runs: read([run(), copy({ made: { today: '-4', total: '-4', worth: '496', at: 1 } })]) }))).toBe('26');
  // A bad day ends no copied trader: only its one limit does, and what it has won in all can go first.
  expect(ideasMost(alsoOf({ runs: read([copy({ made: { today: '-9', total: '30', worth: '530', at: 1 } })]) }))).toBe('50');
  const held = { side: 'long', size: '1', coin: 'TEST', stop: null } as const;
  expect(walkBeside(GO, alsoOf({ runs: read([copy({ holds: [held] })]) }))).toMatchObject({
    is: 'not yet',
    line: 'Your copied trader holds TEST, and nothing protects it.',
  });
  expect(alsoOf({ runs: read([run(), copy({ holds: null })]) }).unread).toEqual(['What your copied trader holds']);
  expect(alsoOf({ runs: read([copy(), copy({ holds: null })]) }).unread).toEqual(['What one of your copied traders holds']);
});
// Catches: "You can go" beside an idea whose trade nothing protects, or that nobody could read.
it('gives no all-clear past an idea that is bare, unread or still on its way', () => {
  const held = { side: 'long', size: '1', coin: 'TEST', stop: null } as const;
  const bare = alsoOf({ runs: read([run({ holds: [held] })]) });
  expect(bareIdea(bare)?.coin).toBe('TEST');
  expect(walkBeside(GO, bare)).toMatchObject({ is: 'not yet', line: 'Your idea holds TEST, and nothing protects it.' });
  expect(walkBeside(GO, alsoOf({ runs: { is: 'unknown', why: '' } }))).toMatchObject({ is: 'cant tell' });
  expect(walkBeside(GO, alsoOf({ runs: { is: 'loading' } }))).toBeUndefined();
  expect(walkBeside(GO, alsoOf({ runs: read([run()]) }))).toBe(GO);
  const first: Walk = { ...GO, is: 'not yet', line: 'BTC has no stop loss.' };
  expect(walkBeside(first, bare)).toBe(first);
});
// Catches: "You can go" and "Yes" past an idea whose trade didn't answer just now. Its account is counted here and nowhere else.
it('takes what an idea holds for unread and never for nothing, while it runs and after it is over', () => {
  for (const some of [{ holds: null }, { state: 'over', holds: null }, { state: 'over', closing: true, holds: null }] as const) {
    const also = alsoOf({ runs: read([run(some)]) });
    expect(also.unread).toEqual(['What your idea holds']);
    expect(walkBeside(GO, also)).toMatchObject({ is: 'cant tell', line: 'What your idea holds can’t be read right now.' });
    const said = answerQuestion({ intent: 'safety', de: false, direct: true } as Question, {
      now: 1,
      positions: [],
      orders: [],
      clearBook: true,
      also,
    });
    expect(said.is).toBe('cant tell');
  }
  // One that never began has nothing to read.
  expect(alsoOf({ runs: read([run({ state: 'waiting', holds: null })]) }).unread).toEqual([]);
});
// Catches: "am i safe" answered "I can’t tell. 1 sub-account holds money" for somebody whose idea has $500 (main, 30 Dec 2026).
it('says beside an all-clear what an idea can still lose, and takes it back where nobody knows', () => {
  const ask = (runs: Known<readonly AlsoRun[]>, de = false) => {
    const said = answerQuestion({ intent: 'safety', de, direct: true } as Question, {
      now: 1,
      positions: [],
      orders: [],
      clearBook: true,
      also: alsoOf({ runs }),
    });
    return [said.is, sentence(said)];
  };
  expect(ask(read([run()]))).toEqual([
    'yes',
    'Yes. Your idea can lose about $10.00 more today. You have no open trades or orders right now.',
  ]);
  expect(ask(read([run()]), true)[1]).toContain('deine Idee kann heute noch etwa 10,00 USD verlieren'.slice(1));
  expect(ask(read([run(), run(), copy()]))[1]).toContain('Your 2 ideas and your copied trader can lose about $40.00 more today.');
  expect(ask(read([run(), copy()]), true)[1]).toContain('eine Idee und dein kopierter Trader können heute noch etwa 30,00 USD verlieren');
  expect(ask(read([]))).toEqual(['yes', 'Yes. You have no open trades or orders right now.']);
  expect(ask({ is: 'unknown', why: '' })).toEqual([
    'cant tell',
    'I can’t tell from the current account data. What your ideas trade can’t be read right now.',
  ]);
  expect(ask({ is: 'loading' })[0]).toBe('cant tell');
  const held = { side: 'long', size: '1', coin: 'TEST', stop: null } as const;
  expect(ask(read([run({ holds: [held] })]))[0]).toBe('no');
});

const HELD = { side: 'long', size: '0.0607', coin: 'ETH', stop: { at: '1559.3', loss: '4.93' } } as const;
// Catches: "Nothing of yours waits at the exchange. Your idea goes on by itself." while the idea held 0.0607 ETH and its stop stood there (beta, 31 Dec 2026).
it('says that nothing waits at the exchange only where that is known of the ideas too', () => {
  const NOTHING = 'Nothing of yours waits at the exchange.',
    says = (runs?: Known<readonly AlsoRun[]>, words = NOTHING) => staysBeside(words, alsoNow(read0(alsoOf(runs ? { runs } : {}))));
  expect(says()).toBe(NOTHING);
  expect(says(read([run({ holds: [] })]))).toBe(NOTHING);
  expect(says(read([run({ holds: [HELD] })]))).toBe(
    'Your account has nothing waiting at the exchange. The stop loss of your idea stays there.',
  );
  expect(says(read([run({ holds: [HELD, { ...HELD, side: 'short', coin: 'BTC' }] })]))).toContain(
    'The 2 stop losses of your idea stay there.',
  );
  // Nothing protects it, not known, still being read, of before: none of them is "nothing".
  for (const runs of [
    read([run({ holds: [{ ...HELD, stop: null }] })]),
    read([run({ holds: null })]),
    { is: 'loading' } as const,
    { is: 'unknown', why: '' } as const,
    { is: 'old', value: [], at: 1 } as const,
  ])
    expect(says(runs)).toBe('Your account has nothing waiting at the exchange.');
  const own = 'Your account has nothing waiting at the exchange.';
  expect(says(read([copy({ holds: [HELD] })]))).toBe(`${own} The stop loss of your copied trader stays there.`);
  expect(says(read([run({ holds: [HELD] }), copy({ id: 'c', holds: [HELD] })]))).toBe(
    `${own} The 2 stop losses of your ideas and copied traders stay there.`,
  );
  expect(says(read([run({ holds: [HELD] })]), 'Your stop loss stays at the exchange.')).toBe('Your stop loss stays at the exchange.');
});
// Catches: "if every price moves" that counts what an idea is worth and leaves out what it would lose.
it('counts what an idea holds where a price moves, and no more than its stop', () => {
  const moved = (move: string, holds: AloneRun['holds'], mark: string | null = '1640') =>
    ideasMoved(alsoOf({ runs: read([run({ holds })]) }), move, () => mark);
  expect(moved('0.1', [HELD])).toEqual({ change: '9.9548', stopped: [] });
  expect(moved('-0.01', [HELD]).change).toBe('-0.99548');
  expect(moved('-0.1', [HELD])).toEqual({ change: '-4.93', stopped: [{ coin: 'ETH', side: 'long', at: '1559.3', loss: '4.93' }] });
  const short = { ...HELD, side: 'short', stop: { at: '1700', loss: '3.7' } } as const;
  // What a copied trader holds falls too, and is never called an idea.
  expect(ideasMoved(alsoOf({ runs: read([copy({ holds: [HELD] })]) }), '-0.1', () => '1640')).toEqual({
    change: '-4.93',
    stopped: [{ coin: 'ETH', side: 'long', at: '1559.3', loss: '4.93', what: 'copy' }],
  });
  expect(moved('0.1', [short]).change).toBe('-3.7');
  expect(moved('-0.1', [short]).change).toBe('9.9548');
  // Without a stop nothing ends it on the way.
  expect(moved('-0.1', [{ ...HELD, stop: null }]).change).toBe('-9.9548');
  // Not known is no nought.
  expect(moved('-0.1', null).change).toBe(null);
  expect(moved('-0.1', [HELD], null).change).toBe(null);
  expect(moved('-0.1', [])).toEqual({ change: '0', stopped: [] });
});
