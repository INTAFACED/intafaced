// @vitest-environment happy-dom
/** What a person can still do, and is told, while something of theirs may trade or can't be read. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Account, Known, Plug, Position, Who } from '../../../plug.ts';
import type { AloneActs, AloneAsk, AloneNow, AlonePart, AloneResult, AloneRun, AloneStarted, AloneTrade } from '../../../plug/alone.ts';
import type { LabResult, LabTest, LabTrade } from '../../../plug/lab.ts';
import type { FromTrading, SpendPart } from '../../../plug/spend.ts';
import type { Lab } from '../state.ts';
import {
  AloneList,
  Compared,
  Did,
  Everything,
  hasAlone,
  Limits,
  listName,
  Offer,
  RunHead,
  RunTrades,
  Start,
  StopIt,
  Unexplained,
} from './parts.tsx';
import { useAlone } from './state.ts';
import { cameBack, madeCents } from '../../../base/also-said.ts';
import { nearest, noBetter } from '../../../base/cents.ts';
import { copyHead } from '../../follow/copy-words.ts';
import { abs, add, cmp, neg, sign } from '../../../base/dec.ts';
import type { FollowCopy } from '../../../plug/follow-copy.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const LOADING = still<never>({ is: 'loading' });

const RUN: AloneRun = {
  id: 'r',
  name: 'Buy the dip',
  coin: 'BTC',
  candleMs: 60_000,
  state: 'over',
  closing: false,
  leaving: false,
  holds: [],
  each: '100',
  stop: '1',
  test: 't',
  limits: { open: '100', times: '1', day: '20', total: '100' },
  made: { today: '0', at: 1 },
  inAll: '12.5',
  worth: '512.5',
  permission: null,
  ends: null,
  needsThem: false,
  unread: false,
  began: 1,
  ended: 2,
  why: 'You stopped it.',
  ownLimit: false,
  byItself: false,
  signals: [],
  log: [],
};
const NOW: AloneNow = { off: false, tradesNothing: false, pays: [], acts: [], unread: [], wallets: [], stays: [] };
const idea = (state: AloneActs['state']): AloneActs => ({ id: 'r', kind: 'strategy', name: 'Buy the dip', state, wallet: null });

let root: Root, box: HTMLElement;
const show = (one: JSX.Element): Promise<void> => act(async () => root.render(one));
const buttons = (): string[] => [...box.querySelectorAll('button')].map((one) => one.textContent ?? '');
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
});
const plugWith = (part: Partial<AlonePart>): Plug =>
  partial<Plug>({
    account: LOADING,
    holdings: LOADING,
    markets: LOADING,
    alone: partial<AlonePart>({ may: LOADING, now: LOADING, runs: LOADING, begun: () => null, ...part }),
  });
function All({ now, runs }: { now: Known<AloneNow>; runs: readonly AloneRun[] }): JSX.Element {
  const plug = plugWith({ now: still(now), runs: still(known(runs)) });
  return <Shown plug={plug} />;
}
const Shown = ({ plug }: { plug: Plug }): JSX.Element => <Everything alone={useAlone(plug)} plug={plug} />;

// Catches: no way to stop anything while an order is still under way, or while a part of it can't be read, beside words that say it may still trade.
it('has a way to stop for as long as anything may still trade', async () => {
  const [close, keep] = ['Stop everything and close', 'Stop everything, keep open trades'];
  for (const [now, runs, stand] of [
    [{ ...NOW, acts: [idea('leaving')] }, [{ ...RUN, leaving: true }], [close]],
    [{ ...NOW, acts: [idea('closing')], unread: ['Orders in parts'] }, [{ ...RUN, closing: true }], [close, keep]],
    [{ ...NOW, acts: [idea('on')] }, [{ ...RUN, state: 'running' }], ['Stop everything']],
    // Being closed already, and nothing else is unknown: there is nothing left to press.
    [{ ...NOW, acts: [idea('closing')] }, [{ ...RUN, closing: true }], []],
  ] as const) {
    await show(<All now={known(now)} runs={runs} />);
    expect(buttons().filter((one) => /^(Stop|Close)/.test(one))).toEqual(stand);
  }
  await show(<All now={known({ ...NOW, tradesNothing: true, hasAssistantAccess: true })} runs={[]} />);
  expect(buttons()).toEqual(['Stop everything']);
  expect(box.textContent).toContain('disconnects Your AI');
  expect(box.textContent).not.toContain('One thing still trades');
  // An order in parts isn't closed by any press, so nothing here promises that.
  const buy: AloneActs = { id: 'b', kind: 'order_in_parts', name: null, state: 'leaving', wallet: null };
  await show(<All now={known({ ...NOW, acts: [buy] })} runs={[]} />);
  expect(buttons()).toEqual(['Stop everything']);
  expect(box.textContent).not.toMatch(/clos|kept/i);
  // Just when nobody can say what trades, somebody wants them most.
  for (const now of [{ is: 'loading' }, { is: 'unknown', why: 'This can’t be read right now.' }] as const) {
    await show(<All now={now} runs={[]} />);
    expect(buttons()).toEqual([close, keep]);
  }
  expect(box.textContent).toContain('This can’t be checked right now.');
  await show(
    <Shown
      plug={{ ...plugWith({ now: still({ is: 'unknown', why: 'Sign in first.' }) }), who: still(known(partial<Who>({ as: 'visitor' }))) }}
    />,
  );
  expect(buttons()).toEqual([]);
  // Kept by their own press, and closed by the next one.
  const holds = [{ side: 'long', size: '0.1', coin: 'BTC', stop: null }] as const;
  await show(<All now={known({ ...NOW, off: true, tradesNothing: true })} runs={[{ ...RUN, holds }]} />);
  expect(buttons()).toContain('Close what you kept');
});

const HOLDS = [{ side: 'long', size: '0.016', coin: 'BTC', stop: null }] as const;
// Catches: "Everything is off" and "Close what you kept" over a trade that nobody can close for them, on a button that does nothing.
it('has their wallet close what is still open once the permission of an idea is gone', async () => {
  const did: string[] = [],
    stuck = { ...RUN, holds: HOLDS, needsThem: true },
    does = {
      stop: async (id: string) => (did.push(`stop ${id}`), { ok: true } as const),
      stopAll: async () => (did.push('stop all'), { ok: true } as const),
      bringBack: async (id: string, closes?: boolean) => (
        did.push(`back ${id}${closes ? ' and close' : ''}`),
        { ok: true, amount: '499.65' } as const
      ),
    },
    now = known({ ...NOW, tradesNothing: true, acts: [idea('needs')] }),
    press = (words: string): Promise<void> =>
      act(async () => [...box.querySelectorAll('button')].find((one) => one.textContent === words)!.click());
  // The list of their ideas can be a moment older than what stands now.
  for (const run of [stuck, { ...stuck, needsThem: false }]) {
    await show(<Shown plug={plugWith({ ...does, now: still(now), runs: still(known([run])) })} />);
    expect(box.querySelector('h2')!.textContent).toBe('One trade is still open, and only your wallet can close it.');
    expect(box.textContent).toContain('0.016 BTC');
    expect(box.textContent).not.toMatch(/is off|you kept/);
    expect(buttons().filter((one) => /^(Stop|Close)/.test(one))).toEqual(['Close it with your wallet and bring its money back']);
  }
  await press('Close it with your wallet and bring its money back');
  expect(did.splice(0)).toEqual(['back r and close']);
  expect(box.textContent).toContain('$499.65 is back');
  // Before it is stopped: one press does both, because stopping alone would leave the trade open.
  const over: AloneRun = { ...RUN, state: 'running', holds: HOLDS, permission: { until: 1, over: true, renews: true } };
  function One(): JSX.Element {
    return <StopIt alone={useAlone(plugWith({ ...does, runs: still(known([over])) }))} run={over} lab={partial<Lab>({})} />;
  }
  await show(<One />);
  await press('Stop it and close with your wallet');
  expect(did).toEqual(['stop r', 'back r and close']);
});

// Catches: a list of ended ideas that doesn't say why each one ended, and money of an older one cut off its end (#21003).
it('says in the list why each one ended, in the words of its own page, and keeps every one whose money still lies there', async () => {
  const why = 'What you let it lose in total is used up.',
    empty = { ...RUN, made: null, worth: null },
    all = [
      { ...empty, id: 'a', why },
      { ...empty, id: 'b' },
      { ...empty, id: 'c' },
      { ...empty, id: 'd' },
      { ...empty, id: 'e', why: null },
      { ...RUN, id: 'f', name: 'The old one' },
    ];
  const List = ({ most }: { most: number }): JSX.Element => (
    <AloneList alone={useAlone(plugWith({ runs: still(known(all)) }))} most={most} stops={false} />
  );
  await show(<List most={4} />);
  const rows = (): string[] => [...box.querySelectorAll('.lab-idea')].map((one) => one.textContent ?? '');
  expect(rows()).toHaveLength(4);
  expect(rows()[0]).toContain('The old one');
  expect(rows()[1]).toContain(why);
  expect(rows()[2]).toContain('You stopped it.');
  await show(<List most={6} />);
  expect(rows().at(-1)).toContain('Why it ended can’t be read right now.');
  await show(<RunHead run={all[0]!} result={null} />);
  expect(box.textContent).toContain(why);
});

const Stops = ({ run }: { run: AloneRun }): JSX.Element => (
  <StopIt alone={useAlone(plugWith({ runs: still(known([run])) }))} run={run} lab={partial<Lab>({})} />
);
// Catches: money that nobody can fetch, because the page can't say today what one that is over is worth.
it('brings the money of one that is over back, also while nobody can say how much it is', async () => {
  const holds = [{ side: 'long', size: '0.1', coin: 'BTC', stop: null }] as const,
    none = { ...RUN, made: null, worth: null };
  for (const [run, stand] of [
    [RUN, ['Bring its $512.50 back']],
    [{ ...none, unread: true }, ['Bring its money back']],
    // What it made today can't be counted, and what lies there is known all the same.
    [{ ...RUN, made: null }, ['Bring its $512.50 back']],
    // Its account went to a newer one, which speaks for what lies there.
    [{ ...none, unread: false }, []],
    [{ ...RUN, worth: '0' }, []],
    [{ ...none, holds: null, unread: true }, ['Close whatever it holds', 'Bring its money back']],
    [{ ...RUN, holds }, ['Close its trade']],
    // We can't close that one any more, so the press that asks us to would do nothing for good.
    [{ ...RUN, holds, needsThem: true }, ['Close its trade and bring its money back']],
    [{ ...RUN, leaving: true }, ['Close whatever it holds']],
    [{ ...RUN, closing: true }, []],
  ] as const) {
    await show(<Stops run={run} />);
    expect(buttons()).toEqual(stand);
  }
});

// Catches: "It is over" and "Everything is off" while the money or the permission somebody had signed for on another device still arrives.
it('names what still arrives for a start that was taken back, and what stands there since', async () => {
  const start: AloneRun = { ...RUN, made: null, inAll: null, worth: '0', began: null, why: null },
    says = async (left: NonNullable<AloneRun['left']>, over: Partial<AloneRun> = {}) => {
      const run = { ...start, ...over, left };
      await show(<RunHead run={run} result={null} />);
      const head = box.textContent!;
      await show(<Stops run={run} />);
      const press = buttons();
      const acts = left.arrives ? [idea('leaving')] : [];
      await show(<All now={known({ ...NOW, off: !left.arrives, tradesNothing: !left.arrives, acts })} runs={[run]} />);
      return { head, press, page: box.textContent! };
    };
  const money = await says({ arrives: 'money', permission: false });
  expect(money.head).toMatch(/never traded.*The money you signed for it has no answer from the exchange yet, so it may still arrive/);
  expect(money.press).toEqual([]);
  expect(money.page).toContain('Stopped, and something you signed is still under way.');
  expect(money.page).toContain('this page names it until that is settled');
  expect(money.page).not.toMatch(/Everything is off|\border\b/);

  // The money that came before it needn't wait for that.
  const permission = await says({ arrives: 'permission', permission: false }, { worth: '200' });
  expect(permission.head).toContain('The permission you signed for it has no answer from the exchange yet');
  expect(permission.press).toEqual(['Bring its $200.00 back']);

  const both = await says({ arrives: null, permission: true }, { worth: '200' });
  expect(both.head).toContain('The exchange still lists the permission you gave it. Nothing here uses it.');
  expect(both.press).toEqual(['Bring its $200.00 back']);
  expect(both.page).toContain('never traded, and $200.00 waits in its account, and the exchange still lists its permission');
  // Nothing was kept there that a press could close.
  expect(both.page).not.toContain('Close what you kept');
  expect((await says({ arrives: null, permission: true })).press).toEqual(['Take its permission back']);
});

// Catches: "Everything is off", or "One thing still trades by itself", over a start that never traded and whose money nobody can look at right now.
it('says of a start that was taken back only that what is left of it can’t be read', async () => {
  const unread = ['What is left of a start you took back'];
  await show(<All now={known({ ...NOW, off: false, tradesNothing: false, acts: [idea('unread')], unread })} runs={[]} />);
  expect(box.textContent).toContain('Not everything can be checked right now.');
  expect(box.textContent).toContain('never traded, and what is left of it can’t be read right now');
  expect(box.textContent).not.toMatch(/Everything is off|may still trade|still trades/);
  expect(buttons()).toEqual([]);
  // Beside something that couldn't be read either, the press stays.
  const two = [...unread, 'Repeated buys'];
  await show(<All now={known({ ...NOW, off: false, tradesNothing: false, acts: [idea('unread')], unread: two })} runs={[]} />);
  expect(box.textContent).toContain('Something of yours may still trade where nothing could be read.');
  expect(buttons()).toContain('Stop everything and close');
});

// Catches: "Automated trading active" over an idea whose permission ended after 90 days, which opens and closes nothing, and no way to let it go on.
it('says when its permission ends, and lets it go on from two weeks before that', async () => {
  const until = Date.parse('2026-03-31T00:00:00.000Z'),
    may = (over: boolean, renews: boolean): AloneRun => ({ ...RUN, state: 'running', permission: { until, over, renews } }),
    says = async (run: AloneRun): Promise<string> => (await show(<RunHead run={run} result={null} />), box.textContent!);
  await show(<Stops run={may(false, false)} />);
  expect(buttons()).toEqual(['Stop it']);
  await show(<Stops run={may(false, true)} />);
  expect(buttons()).toEqual(['Let it go on', 'Stop it']);
  expect(await says(may(false, true))).toMatch(/Automated trading active.* lets it trade only until 3\d Mar/);
  expect(await says(may(true, true))).toMatch(/permission to trade ended .*opens and closes nothing/);
  expect(await says(may(true, true))).not.toContain('Automated trading active');
});

// Catches: money that seems gone, because what it made today can't be counted.
it('says what lies in its account while nobody can count what it made', async () => {
  await show(<RunHead run={{ ...RUN, state: 'running', made: null, inAll: null }} result={null} />);
  expect(box.textContent).toMatch(/PnL unavailable\..*Strategy balance \$512\.50\./);
});

// Catches: "It has made $12.50." as if that were sure, while nobody can say how many trades stand behind it.
it('says that it is too early to say while the trades can’t be read', async () => {
  await show(<RunHead run={{ ...RUN, state: 'running' }} result={null} />);
  expect(box.querySelector('h2')!.textContent).toBe('Too early to say: it has made $12.50.');
});

// Catches: "It lost $0.02", as if that were the end of it, while the trade it held is still being closed and comes to $0.15.
it('calls no number the last one while it still closes something', async () => {
  const result = partial<AloneResult>({ money: '1000', trades: [] }),
    head = async (run: AloneRun): Promise<string> => (
      await show(<RunHead run={run} result={result} />),
      box.querySelector('h2')!.textContent!
    );
  expect(await head({ ...RUN, inAll: '-0.02', closing: true })).toBe('It has lost $0.02 on $1,000.');
  expect(await head({ ...RUN, inAll: '-0.02' })).toBe('It lost $0.02 on $1,000.');
});

// Catches: a page that works out by itself what its idea made, beside a list of the same ideas that says another figure.
it('says what it made as the list says it, and nothing where that isn’t known', async () => {
  const old = { ...RUN, made: null, inAll: null, worth: null, unread: false },
    result = partial<AloneResult>({ money: '500', trades: [] }),
    head = async (run: AloneRun): Promise<string> => (
      await show(<RunHead run={run} result={result} />),
      box.querySelector('h2')!.textContent!
    );
  expect(await head({ ...old, inAll: '-3.35' })).toBe('It lost $3.35 on $500.');
  expect(await head(old)).toBe('PnL unavailable.');
  expect(await head({ ...old, state: 'running' })).toBe('PnL unavailable.');
});

// Catches: a trade that lost $20.68 by its prices beside an idea that lost $14.96, and nobody says that the exchange covered the rest.
it('says what the exchange covered or kept when it closed a trade by force, and what no trade explains', async () => {
  const trade = { n: 1, side: 'long' as const, inAt: 1, outAt: 2, net: '-14.9649', percent: '-1.5' },
    of = async (more: Partial<AloneResult>): Promise<string> => {
      const result = partial<AloneResult>({ money: '1000', until: 2, trades: [trade], ...more });
      await show(
        <>
          <RunTrades result={result} run={RUN} />
          <Unexplained result={result} />
        </>,
      );
      return box.textContent!;
    };
  expect(await of({ trades: [{ ...trade, settled: '5.715826' }] })).toContain('Liquidated. The exchange covered $5.72 of the loss.');
  expect(await of({ trades: [{ ...trade, settled: '-1.2' }] })).toContain('Liquidated. The exchange kept the remaining margin of $1.20.');
  const whole = await of({});
  expect(whole).not.toContain('by force');
  expect(whole).not.toContain('Its account');
  expect(await of({ unexplained: '0.000000000000000003' })).toBe(whole);
  expect(await of({ unexplained: '-0.35' })).toContain('Its account made $0.35 less than its trades and what is open now come to.');
  expect(await of({ unexplained: '2' })).toContain('Its account made $2.00 more than');
});

const dollarsIn = (words: string): string => {
    const [, minus = '', many = '0'] = /([−-]?)\$([\d,]+(?:\.\d+)?)/.exec(words) ?? [];
    return `${minus && '-'}${many.replaceAll(',', '')}`;
  },
  said = (words: string): string => (words.includes('lost') ? neg(dollarsIn(words)) : dollarsIn(words));
/** What each place on its page and in the list says that it made, and what the button that brings its money back says. */
async function written(run: AloneRun, nets: readonly string[]): Promise<{ made: readonly string[]; brings: string | null }> {
  const result = partial<AloneResult>({
      money: '1000',
      until: 2,
      trades: nets.map((net, n) => ({ n, side: 'long' as const, inAt: 1, outAt: 2, net, percent: null })),
    }),
    texts = (all: string): string[] => [...box.querySelectorAll(all)].map((one) => one.textContent ?? '');
  await show(<Written run={run} result={result} />);
  const made = said(box.querySelector('h2')!.textContent!.split(' on ')[0]!),
    button = buttons().find((one) => one.startsWith('Bring its')),
    // The page of a copied trader says it in words of its own.
    head = copyHead(
      partial<FollowCopy>({
        state: run.state,
        closing: run.closing,
        holds: run.holds,
        began: 1,
        made: { total: run.inAll! },
        terms: partial<FollowCopy['terms']>({ money: '1000' }),
      }),
    );
  expect(head.tone, run.inAll!).toBe(['down', '', 'up'][sign(made) + 1]);
  for (const lost of texts('.alone-limits .n')) expect(cmp(dollarsIn(lost), sign(made) < 0 ? abs(made) : '0'), lost).toBe(0);
  return {
    made: [
      made,
      dollarsIn(texts('.its-line b').at(-1)!),
      add('0', ...texts('.lab-trades td:last-child').map(dollarsIn)),
      dollarsIn(head.lit),
    ],
    brings: button === undefined ? null : dollarsIn(button),
  };
}
/** From nothing to some hundred dollars, two of three are losses, and each has another end behind the cent. */
const AMOUNTS = [
  ...Array.from({ length: 200 }, (_, i) => `${i % 3 ? '-' : ''}${(i * i) % 611}.${String((i * 7_919 + 41) % 1_000_000).padStart(6, '0')}`),
  ...[
    '-2.664',
    '-0.375',
    '-0.12088',
    '0.12088',
    '0.12588',
    '-0.000001',
    '0.000001',
    '-0.004999',
    '0.009999',
    '-0.01',
    '0.01',
    '0',
    '-2',
    '3',
  ],
];
/** Three trades that come to it, and none of them in whole cents. */
const netsOf = (inAll: string): string[] => ['-1.003333', add(inAll, '3.34'), '-2.336667'];

// Catches: a closed idea that lost $0.13 beside Home, where the same trade lost $0.12, and "$999.87 is back" where $999.88 came (#22798).
it('writes what a finished one made as Home writes it, and promises no cent more before the money moves', async () => {
  for (const inAll of AMOUNTS) {
    const worth = add('1000', inAll),
      { made, brings } = await written({ ...RUN, inAll, worth, made: { today: inAll, at: 1 } }, netsOf(inAll));
    for (const one of made) expect(cmp(one, nearest(inAll)), `${inAll} reads ${one}`).toBe(0);
    expect(cmp(brings!, noBetter(worth)), `${inAll} brings ${brings}`).toBe(0);
    // What it got, what it made and what came back add up. Exactly half a cent goes up in what came back and away from nothing in a loss, as on Home.
    if (!/\.\d\d50*$/.test(inAll)) expect(cmp(cameBack(worth)!, add('1000', made[0]!)), inAll).toBe(0);
  }
  for (const [inAll, reads] of [
    ['-0.12088', '-0.12'],
    ['-0.12588', '-0.13'],
    ['0.12088', '0.12'],
    ['0.12588', '0.13'],
  ] as const) {
    const { made } = await written({ ...RUN, inAll, worth: add('1000', inAll), made: { today: inAll, at: 1 } }, [inAll]);
    expect(made.map((one) => cmp(one, reads))).toEqual([0, 0, 0, 0]);
  }
});

// Catches: a loss that still runs, or that nobody can call the last one, and reads a cent smaller than it is.
it('never writes what still runs better than it is, whatever the amount', async () => {
  const open: readonly Partial<AloneRun>[] = [{ holds: HOLDS }, { state: 'running', holds: HOLDS }, { closing: true }, { holds: null }];
  for (const [i, inAll] of AMOUNTS.entries()) {
    const run = { ...RUN, inAll, worth: add('1000', inAll), made: { today: inAll, at: 1 }, ...open[i % open.length] },
      { made } = await written(run, netsOf(inAll));
    for (const one of made) expect(cmp(one, noBetter(inAll)), `${inAll} reads ${one}`).toBe(0);
  }
  for (const some of [...open, { leaving: true }]) expect(madeCents({ ...RUN, ...some }, '-0.12088')).toBe(noBetter('-0.12088'));
});
function Written({ run, result }: { run: AloneRun; result: AloneResult }): JSX.Element {
  const alone = useAlone(plugWith({ runs: still(known([run])) }));
  return (
    <>
      <RunHead run={run} result={result} />
      <Limits run={run} />
      <RunTrades result={result} run={run} />
      <StopIt alone={alone} run={run} lab={partial<Lab>({})} />
      <div className="its-line">
        <AloneList alone={alone} />
      </div>
    </>
  );
}

const TEST = partial<LabTest>({
  id: 't',
  coin: 'BTC',
  name: 'Buy the dip',
  step: '1h',
  words: 'buy the dip',
  rates: partial<LabTest['rates']>({ fee: '0.045', app: '0.025' }),
  // The page doesn't know what a trade was worth in the test, so only the service can say that these are far larger.
  asRun: partial<NonNullable<LabTest['asRun']>>({ stop: '1', target: null, open: [], each: null }),
});
const RESULT = partial<LabResult>({
  start: '1000',
  list: [],
  net: '1',
  trades: 20,
  trust: partial<NonNullable<LabResult['trust']>>({ verdict: 'nothing_against_it', checks: [] }),
});
// Catches: the same start open twice. It trades in one place, and the other still says "Go on", or shows an empty form for a second one with new money.
it.each([
  ['another tab', true],
  ['another device', false],
])('goes to the one that trades when %s finished the same start', async (_, forgets) => {
  const ask = partial<AloneAsk>({ id: 'r', test: 't', money: '500', each: '200', limits: { ...RUN.limits }, bigger: false });
  let begun: AloneAsk | null = ask,
    list: Known<readonly AloneRun[]> = known([{ ...RUN, state: 'waiting' }]);
  const heard = new Set<() => void>(),
    plug = plugWith({
      begun: () => begun,
      result: () => LOADING,
      runs: { read: () => list, watch: (tell) => (heard.add(tell), () => void heard.delete(tell)) },
    });
  let at!: ReturnType<typeof useAlone>;
  function Tab(): null {
    at = useAlone(plug);
    return null;
  }
  await show(<Tab />);
  await act(async () => at.open('t'));
  expect(at.view).toEqual({ is: 'start', test: 't' });
  if (forgets) begun = null;
  list = known([{ ...RUN, state: 'running' }]);
  await act(async () => heard.forEach((tell) => tell()));
  expect(at.view).toEqual({ is: 'run', id: 'r' });
});

// Catches: the reason a start was turned down, gone by itself as soon as the list of their ideas says what that same press did.
it.each<[string, AloneRun['state'] | null, AloneRun, string]>([
  ['is over for good', 'waiting', { ...RUN, state: 'over' }, 'This start is over for good, and it traded nothing.'],
  ['was turned down in the wallet halfway', null, { ...RUN, state: 'waiting' }, 'You turned it down in your wallet, so it doesn’t trade.'],
  ['stands on another device', null, { ...RUN, id: 'other', state: 'running' }, 'This idea trades by itself already.'],
])('keeps saying why a start that %s was turned down, until the next press', async (_, before, after, words) => {
  const ask = partial<AloneAsk>({
    id: 'r',
    test: 't',
    money: '500',
    each: '200',
    stop: '1',
    named: [],
    bigger: false,
    limits: { ...RUN.limits, open: '200' },
  });
  let begun: AloneAsk | null = ask,
    list: Known<readonly AloneRun[]> = known(before ? [{ ...RUN, state: before }] : []),
    answer!: (a: AloneStarted) => void;
  const heard = new Set<() => void>(),
    plug = plugWith({
      begun: () => begun,
      start: () => new Promise<AloneStarted>((done) => (answer = done)),
      runs: { read: () => list, watch: (tell) => (heard.add(tell), () => void heard.delete(tell)) },
    });
  let at!: ReturnType<typeof useAlone>;
  function Form(): JSX.Element {
    at = useAlone(plug);
    return <Start alone={at} lab={partial<Lab>({ rows: LOADING.read() })} test={TEST} result={RESULT} />;
  }
  await show(<Form />);
  await act(async () => at.open('t'));
  const go = () => box.querySelector<HTMLButtonElement>('button[type=submit]')!,
    said = () => box.querySelector('[role=alert]')?.textContent;
  await act(async () => go().click());
  const stands = after.id === 'r' && after.state === 'waiting';
  if (!stands) begun = null;
  await act(async () => answer({ is: 'no', words, begun: stands }));
  expect(said()).toBe(words);
  // The list is asked for again after every start, so it changes right after the answer, and again whenever another device does something.
  for (const now of [[after], [after, { ...RUN, id: 'next', state: 'waiting' as const }], [{ ...after, state: 'over' as const }]]) {
    list = known(now);
    await act(async () => heard.forEach((tell) => tell()));
    expect(said()).toBe(words);
  }
  // Their next press is what takes it away.
  await act(async () => at.look({ is: 'start', test: 't' }));
  expect(said()).toBeUndefined();
});

// Catches: a form that knows what lies in the account and still refuses for lack of free money (#21034).
it('starts with what an earlier idea left and only the rest from the free money, once both are known', async () => {
  const asked: AloneAsk[] = [],
    typed = { money: '1100', each: '200', day: '50', total: '200' } as const;
  let at!: ReturnType<typeof useAlone>;
  function Form({ plug }: { plug: Plug }): JSX.Element {
    at = useAlone(plug);
    return <Start alone={at} lab={partial<Lab>({ rows: LOADING.read() })} test={TEST} result={RESULT} />;
  }
  const plugOf = (part: Partial<AlonePart>): Plug => ({
      ...plugWith({
        runs: still(known([RUN])),
        free: still(known(['1000'])),
        start: async (ask) => (asked.push(ask), { is: 'trades', id: ask.id }),
        ...part,
      }),
      account: still(known(partial<Account>({ withdrawable: '300' }))),
    }),
    submit = () => box.querySelector<HTMLButtonElement>('button[type=submit]')!,
    said = () => box.querySelector('#alone-about-money')!.textContent;
  // Nobody can say it while either of the two can't be read, so it is judged by the whole amount.
  await show(<Form plug={plugOf({ free: LOADING })} />);
  await act(async () => at.open('t'));
  for (const [what, value] of Object.entries(typed))
    await act(async () => at.form(TEST, null, '1000').set(what as keyof typeof typed, value));
  expect([said(), submit().disabled]).toEqual(['You have $300.00 free.', true]);
  await show(<Form plug={plugOf({ runs: LOADING })} />);
  expect([said(), submit().disabled]).toEqual(['You have $300.00 free.', true]);
  await show(<Form plug={plugOf({})} />);
  expect(submit().disabled).toBe(false);
  expect(box.textContent).toContain('$1,000.00 is in that account from an earlier idea, and $100.00 more goes in');
  await act(async () => submit().click());
  expect(asked.map((one) => one.money)).toEqual(['1100']);
});

// Catches: a form that says "$0.00 free" while an open trade without a stop loss holds everything, on the desktop or on the phone (#21113).
it.each([false, true])('names the open trade that holds the money, and lets it start once that is settled (phone: %s)', async (phone) => {
  let at!: ReturnType<typeof useAlone>;
  function Form({ plug }: { plug: Plug }): JSX.Element {
    at = useAlone(plug);
    return <Start alone={at} lab={partial<Lab>({ rows: LOADING.read() })} test={TEST} result={RESULT} phone={phone} />;
  }
  const plugOf = (withdrawable: string, stop: Position['stop'], trading: Partial<FromTrading>): Plug => ({
      ...plugWith({ runs: still(known([])), free: still(known([])) }),
      account: still(known(partial<Account>({ free: '4104.32', withdrawable }))),
      positions: still(known([partial<Position>({ market: 'BTC-PERP', side: 'long', size: '0.01', stop, guardsRead: 'known' })])),
      spend: partial<SpendPart>({ trading: still(known(partial<FromTrading>(trading))) }),
    }),
    why = 'None of your $4,104.32 can go to it while your BTC trade has no stop loss. Set one on that trade first.',
    about = () => box.querySelector('#alone-about-money')!.textContent,
    footer = () => box.querySelector('footer p')!.textContent,
    submit = () => box.querySelector<HTMLButtonElement>('button[type=submit]')!;
  await show(<Form plug={plugOf('0', null, { held: 'missing', words: 'Your BTC trade has no stop loss.' })} />);
  await act(async () => at.open('t'));
  expect([about(), footer()]).toEqual([why, why]);
  for (const [what, value] of Object.entries({ money: '100', each: '50', day: '10', total: '50' }))
    await act(async () => at.form(TEST, null, '1000').set(what as 'money', value));
  expect([about(), footer(), submit().disabled]).toEqual([why, why, true]);
  expect(box.textContent).not.toContain('$0.00 free');
  await show(<Form plug={plugOf('4100', partial<NonNullable<Position['stop']>>({ trigger: '1' }), { held: 'free', words: null })} />);
  expect(about()).toBe('$4,100.00 can go to it now. Your open trades need the rest of your $4,104.32.');
  expect(submit().disabled).toBe(false);
});

// Catches: a yes to one size that lets a larger one through, or that comes back by itself after the number was changed.
it('asks again for every other size, and never twice for the same one', async () => {
  const asked: AloneAsk[] = [];
  const start = async (ask: AloneAsk): Promise<AloneStarted> => {
    asked.push(ask);
    return ask.bigger ? { is: 'trades', id: ask.id } : { is: 'asks', verdict: 'nothing_against_it', says: '', big: true, begun: false };
  };
  const plug = plugWith({ start, runs: still(known([])) });
  let set!: (what: 'money' | 'each' | 'day' | 'total', value: string) => void;
  function Form(): JSX.Element {
    const alone = useAlone(plug);
    set = alone.form(TEST, null, '1000').set;
    return <Start alone={alone} lab={partial<Lab>({ rows: LOADING.read() })} test={TEST} result={RESULT} />;
  }
  await show(<Form />);
  const type = (what: Parameters<typeof set>[0], value: string): Promise<void> => act(async () => set(what, value)),
    named = (words: string) => [...box.querySelectorAll('button')].find((one) => one.textContent === words),
    press = (words: string): Promise<void> => act(async () => named(words)!.click()),
    submit = () => box.querySelector<HTMLButtonElement>('button[type=submit]')!,
    BIG = 'I want them that large',
    isYes = () => named(BIG)?.getAttribute('aria-pressed');
  for (const [what, value] of [
    ['money', '1000'],
    ['each', '500'],
    ['day', '50'],
    ['total', '200'],
  ] as const)
    await type(what, value);
  expect(named(BIG)).toBeUndefined();
  await act(async () => submit().click());
  expect(asked).toHaveLength(1);
  expect([isYes(), submit().disabled]).toEqual(['false', true]);
  // One dollar more is asked about too, and so is the same trade out of less money.
  await type('each', '501');
  expect([isYes(), submit().disabled]).toEqual(['false', true]);
  await type('each', '450');
  expect(named(BIG)).toBeUndefined();
  await type('money', '900');
  expect(isYes()).toBe('false');
  await type('money', '1000');
  await type('each', '500');
  await press(BIG);
  expect([isYes(), submit().disabled]).toEqual(['true', false]);
  // The same amount in another way of writing keeps the yes. Any other number takes it away, also once the old one is back.
  await type('each', '500.00');
  expect(isYes()).toBe('true');
  await type('each', '499');
  await type('each', '500');
  expect([isYes(), submit().disabled]).toEqual(['false', true]);
  await press(BIG);
  await act(async () => submit().click());
  expect(asked.map((one) => [one.each, one.bigger])).toEqual([
    ['500', false],
    ['500', true],
  ]);
});

// Catches: a second idea with money of its own, started by somebody who never saw that the first one trades already.
it('starts another one beside one that stands only after a press that says so', async () => {
  const asked: AloneAsk[] = [],
    first: AloneRun = { ...RUN, id: 'first', state: 'running' },
    start = async (ask: AloneAsk): Promise<AloneStarted> => (asked.push(ask), { is: 'trades', id: ask.id });
  let set!: (what: 'money' | 'each' | 'day' | 'total', value: string) => void;
  function Form({ runs }: { runs: readonly AloneRun[] }): JSX.Element {
    const alone = useAlone(plugWith({ start, runs: still(known(runs)) }));
    set = alone.form(TEST, null, '1000').set;
    return <Start alone={alone} lab={partial<Lab>({ rows: LOADING.read() })} test={TEST} result={RESULT} />;
  }
  await show(<Form runs={[]} />);
  for (const [what, value] of Object.entries({ money: '500', each: '100', day: '20', total: '100' }))
    await act(async () => set(what as Parameters<typeof set>[0], value));
  const submit = () => box.querySelector<HTMLButtonElement>('button[type=submit]')!;
  expect([submit().textContent, submit().disabled]).toEqual(['Let it trade', false]);
  // Now another tab started it, and this one hears of it with the form filled in.
  await show(<Form runs={[first]} />);
  expect(box.textContent).toContain('This idea already trades by itself');
  expect([submit().textContent, submit().disabled]).toEqual(['Start another one', true]);
  await act(async () => [...box.querySelectorAll('button')].find((one) => one.textContent === 'I want another one')!.click());
  expect(submit().disabled).toBe(false);
  // A yes to another one beside this one says nothing about a third.
  await show(<Form runs={[{ ...first, id: 'next' }, first]} />);
  expect(submit().disabled).toBe(true);
  await show(<Form runs={[first]} />);
  await act(async () => submit().click());
  expect(asked.map((one) => one.beside)).toEqual([['first']]);
});

// Catches: "It isn’t there any more." on the page of an idea that was given its money a moment ago, because the list was read before it (#21003).
it('never calls one that has just begun gone', async () => {
  let at!: ReturnType<typeof useAlone>;
  function Form(): JSX.Element {
    at = useAlone(plugWith({ start: async (ask) => ({ is: 'trades', id: ask.id }), runs: still(known([])) }));
    return <Start alone={at} lab={partial<Lab>({ rows: LOADING.read() })} test={TEST} result={RESULT} />;
  }
  await show(<Form />);
  await act(async () => at.open('t'));
  for (const [what, value] of Object.entries({ money: '500', each: '100', day: '20', total: '100' }))
    await act(async () => at.form(TEST, null, '1000').set(what as 'money', value));
  await act(async () => box.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
  expect([at.view?.is, at.run, at.missing]).toEqual(['run', null, 'Reading what it does.']);
  await act(async () => at.look({ is: 'run', id: 'never' }));
  expect(at.missing).toBe('It isn’t there any more.');
});

// Catches: "$500.00 goes into that account" while the wallet is asked for $1.60, and a page that never says where the rest came from.
it('says what lies in the account it takes over, before the start, while it is signed and on its page', async () => {
  const line = (): string => box.querySelectorAll('.alone-signs li')[2]!.textContent!,
    left: AloneRun = { ...RUN, id: 'old', worth: '498.4', made: null };
  let set!: (what: 'money' | 'each' | 'day' | 'total', value: string) => void,
    tell!: (now: 'move_money', goesIn: string) => void,
    list: Known<readonly AloneRun[]> = known([left]),
    begun: AloneAsk | null = null;
  const heard = new Set<() => void>(),
    plug = (free: Known<readonly (string | null)[]>): Plug =>
      plugWith({
        free: still(free),
        begun: () => begun,
        start: (ask, step) => ((begun = ask), (tell = step), new Promise<AloneStarted>(() => {})),
        runs: { read: () => list, watch: (one) => (heard.add(one), () => void heard.delete(one)) },
      });
  function Form({ plug: one }: { plug: Plug }): JSX.Element {
    const alone = useAlone(one);
    set = alone.form(TEST, null, '1000').set;
    return (
      <>
        <button type="button" id="open" onClick={() => alone.open('t')} />
        <Start alone={alone} lab={partial<Lab>({ rows: LOADING.read() })} test={TEST} result={RESULT} />
      </>
    );
  }
  const lies = plug(known(['498.4']));
  await show(<Form plug={lies} />);
  await act(async () => box.querySelector<HTMLButtonElement>('#open')!.click());
  for (const [what, value] of Object.entries({ money: '500', each: '100', day: '20', total: '100' }))
    await act(async () => set(what as Parameters<typeof set>[0], value));
  const both = '$498.40 is in that account from an earlier idea, and $1.60 more goes in';
  expect(line()).toBe(both);
  await show(<Form plug={plug({ is: 'unknown', why: 'x' })} />);
  expect(line()).toBe('Whatever that account lacks of $500.00 goes in');
  await show(<Form plug={plug(known([]))} />);
  expect(line()).toBe('$500.00 goes into that account');
  // It said that all of it goes in. Then the service took over an account after all, and the wallet is asked for less.
  await act(async () => box.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
  await act(async () => tell('move_money', '1.6'));
  expect(line()).toBe(both);
  // After a reload nothing of that press is left, and the list says what lies there.
  await act(async () => root.unmount());
  root = createRoot(box);
  list = known([{ ...RUN, id: begun!.id, state: 'waiting', worth: '498.4', made: null, began: null }]);
  await show(<Form plug={plug({ is: 'loading' })} />);
  await act(async () => box.querySelector<HTMLButtonElement>('#open')!.click());
  expect(line()).toBe(both);
  const words = 'Your wallet moved 1.6 USDC into the sub-account; the venue lists the move.';
  await show(<Did run={{ ...RUN, log: [{ at: 1, words }] }} money="500" />);
  expect(box.textContent).toContain('$498.40 was in its account from an earlier idea, and $1.60 more went in.');
});

const Listed = ({ runs }: { runs: readonly AloneRun[] }): JSX.Element => (
  <AloneList alone={useAlone(plugWith({ runs: still(known(runs)) }))} />
);
// Catches: money that trades BTC under words that name SOL, with nothing but a small picture that says so.
it('names the coin of every idea that trades, whatever coin its words name', async () => {
  const name = 'Short SOL on the 1 hour chart';
  await show(<Listed runs={['SOL', 'BTC'].map((coin) => ({ ...RUN, id: coin, coin, name, state: 'running' }))} />);
  const said = [...box.querySelectorAll('.lab-idea .name small')].map((one) => one.textContent);
  expect(said).toEqual([expect.stringContaining('On SOL · Trades by itself'), expect.stringContaining('On BTC · Trades by itself')]);
});

// Catches: "Continue in Your AI" with nothing to press, for a start that can't go on there any more.
it('can always take back a start that began in Your AI', async () => {
  const stopped: string[] = [];
  const ask = partial<AloneAsk>({
    id: 'job',
    test: 't',
    assistant: { until: '2099-01-01T00:00:00.000Z', ordersPerMinute: 2 },
    money: '500',
    each: '100',
    stop: '1',
    limits: { open: '100', times: '1', day: '20', total: '100' },
    accepts: null,
    bigger: false,
    named: [],
  });
  const plug = plugWith({
    begun: () => ask,
    stop: async (id) => {
      stopped.push(id);
      return { ok: true };
    },
  });
  const Asked = (): JSX.Element => (
    <Offer
      alone={useAlone(plug)}
      lab={partial<Lab>({ rows: still(known([])) as never })}
      test={partial<LabTest>({ id: 't' })}
      result={RESULT}
    />
  );
  await show(<Asked />);
  expect(box.textContent).toContain(
    'You chose the limits and end time in Your AI. If you can’t continue there, you can take it back here.',
  );
  expect(buttons()).toEqual(['Take it back']);
  await act(async () => box.querySelector('button')!.click());
  expect(stopped).toEqual(['job']);
});

// Catches: "Made money 1 of 2" beside a best, a worst and an average trade that all lost, because only the first counted one that was still open (#21291).
it('counts every figure beside its test over the same closed trades, and says which one is left out', async () => {
  const then = (n: number, net: string, percent: string, ended: LabTrade['ended']) => partial<LabTrade>({ n, net, percent, ended }),
    now = (n: number, net: string | null, percent: string | null) =>
      partial<AloneTrade>({ n, net, percent, inAt: n, outAt: percent === null ? null : n + 1 }),
    test = partial<LabTest>({ from: 0, until: 10 }),
    beside = async (trades: AloneTrade[], list: LabTrade[]): Promise<{ rows: Record<string, string[]>; words: string }> => {
      // The `won` of a test counts one that is still open as well.
      const result = partial<AloneResult>({ trades, won: trades.filter((t) => t.net === '3').length, lost: 0, from: 0, until: 10 }),
        of = partial<LabResult>({ list, trades: list.length, won: list.filter((t) => t.net === '104').length, trust: null });
      await show(<Compared run={RUN} result={result} test={test} of={of} />);
      return {
        rows: Object.fromEntries(
          [...box.querySelectorAll('tbody tr')].map((row) => [
            row.querySelector('th')!.textContent!,
            [...row.querySelectorAll('td')].map((one) => one.textContent!),
          ]),
        ),
        words: [...box.querySelectorAll('p')].map((one) => one.textContent).join(' '),
      };
    },
    lost = then(1, '-41.8', '-4.18', 'stop'),
    open = then(2, '104', '10.4', 'end');
  const left = await beside([now(1, '3', '0.3'), now(2, '-5', '-0.5')], [lost, open]);
  expect(left.rows).toMatchObject({
    'A trade, on average': ['−0.10%', '−4.18%'],
    'Made money': ['1 of 2', '0 of 1'],
    'Best trade': ['+0.30%', '−4.18%'],
    'Worst trade': ['−0.50%', '−4.18%'],
  });
  expect(left.words).toBe('Its test ended with a trade still open. That one counts only in the last row.');
  // The same for one that the run itself has open, and nothing is said where nothing is left out.
  const both = await beside([now(1, '3', '0.3'), now(2, null, null)], [lost, open]);
  expect(both.rows['Made money']).toEqual(['1 of 1', '0 of 1']);
  expect(both.words).toBe('The trade it has open and the one its test left open count only in the last row.');
  expect((await beside([now(1, null, null)], [lost])).words).toBe('The trade it has open counts only in the last row.');
  const whole = await beside([now(1, '3', '0.3')], [lost, then(2, '104', '10.4', 'rule')]);
  expect([whole.rows['Made money'], whole.words]).toEqual([['1 of 1', '1 of 2'], '']);
  // A test that closed nothing says so in every figure.
  const none = await beside([], [open]);
  expect(['A trade, on average', 'Made money', 'Best trade', 'Worst trade'].map((name) => none.rows[name])).toEqual(
    Array(4).fill(['–', '–']),
  );
});

// Catches: an idea that trades while Lab shows neither it nor a way to stop it, because its list couldn't be read (#22349).
it('says that the list of ideas can’t be read, and keeps the way to stop everything', async () => {
  const why = 'This can’t be read right now, so nobody can say that nothing trades.';
  function Beside({
    runs,
    now = { is: 'loading' },
    as = 'person',
  }: {
    runs: Known<never[]>;
    now?: Known<AloneNow>;
    as?: Who['as'];
  }): JSX.Element {
    const alone = useAlone({
      ...plugWith({ runs: still(runs), now: still(now) }),
      who: still(known(partial<Who>({ as }))),
    });
    return hasAlone(alone) ? (
      <section>
        <h2>{listName(alone)}</h2>
        <AloneList alone={alone} />
      </section>
    ) : (
      <></>
    );
  }
  const unread = { is: 'unknown', why } as const;
  for (const now of [{ is: 'loading' }, unread, known(NOW), known({ ...NOW, off: true, tradesNothing: true })] as const) {
    await show(<Beside runs={unread} now={now} />);
    expect(box.querySelector('h2')?.textContent).toBe('Trading by itself');
    expect(box.textContent).toContain(why);
    expect(buttons()).toEqual(['Stop everything']);
  }
  // Nobody is signed in, the list is on its way, or it was read and is empty: there is nothing to say.
  await show(<Beside runs={{ is: 'unknown', why: 'Sign in first.' }} as="visitor" />);
  expect(box.textContent).toBe('');
  for (const runs of [{ is: 'loading' }, known([])] as const) {
    await show(<Beside runs={runs} />);
    expect(box.textContent).toBe('');
  }
});
