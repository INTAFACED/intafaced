// @vitest-environment happy-dom
/** What a person can still do, and is told, while something of theirs may trade or can't be read. */
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Known, Plug } from '../../../plug.ts';
import type { AloneActs, AloneAsk, AloneNow, AlonePart, AloneResult, AloneRun, AloneStarted } from '../../../plug/alone.ts';
import type { LabResult, LabTest } from '../../../plug/lab.ts';
import { useBeside } from '../../columns/beside.tsx';
import type { Lab } from '../state.ts';
import { Everything, RunHead, Start, StopIt } from './parts.tsx';
import { useAlone } from './state.ts';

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
  made: { today: '0', total: '12.5', worth: '512.5', at: 1 },
  unread: false,
  began: 1,
  ended: 2,
  why: 'You stopped it.',
  ownLimit: false,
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
  // A repeated buy isn't closed by any press, so nothing here promises that.
  const buy: AloneActs = { id: 'b', kind: 'recurring_buy', name: null, state: 'leaving', wallet: null };
  await show(<All now={known({ ...NOW, acts: [buy] })} runs={[]} />);
  expect(buttons()).toEqual(['Stop everything']);
  expect(box.textContent).not.toMatch(/clos|kept/i);
  await show(<All now={{ is: 'loading' }} runs={[]} />);
  expect(buttons()).toEqual([close, keep]);
  // Kept by their own press, and closed by the next one.
  const holds = [{ side: 'long', size: '0.1', coin: 'BTC', stop: null }] as const;
  await show(<All now={known({ ...NOW, off: true, tradesNothing: true })} runs={[{ ...RUN, holds }]} />);
  expect(buttons()).toContain('Close what you kept');
});

const Stops = ({ run }: { run: AloneRun }): JSX.Element => (
  <StopIt alone={useAlone(plugWith({ runs: still(known([run])) }))} run={run} lab={partial<Lab>({})} />
);
// Catches: money that nobody can fetch, because the page can't say today what one that is over is worth.
it('brings the money of one that is over back, also while nobody can say how much it is', async () => {
  for (const [run, stand] of [
    [RUN, ['Bring its $512.50 back']],
    [{ ...RUN, made: null, unread: true }, ['Bring its money back']],
    // Its account went to a newer one, which speaks for what lies there.
    [{ ...RUN, made: null, unread: false }, []],
    [{ ...RUN, made: { ...RUN.made!, worth: '0' } }, []],
    [{ ...RUN, holds: null, made: null, unread: true }, ['Close whatever it holds', 'Bring its money back']],
    [{ ...RUN, leaving: true }, ['Close whatever it holds']],
    [{ ...RUN, closing: true }, []],
  ] as const) {
    await show(<Stops run={run} />);
    expect(buttons()).toEqual(stand);
  }
});

// Catches: "It has made $12.50." as if that were sure, while nobody can say how many trades stand behind it.
it('says that it is too early to say while the trades can’t be read', async () => {
  await show(<RunHead run={{ ...RUN, state: 'running' }} result={null} />);
  expect(box.querySelector('h2')!.textContent).toBe('Too early to say: it has made $12.50.');
});

// Catches: "It lost $0.02", as if that were the end of it, while the trade it held is still being closed and comes to $0.15.
it('calls no number the last one while it still closes something', async () => {
  const result = partial<AloneResult>({ money: '1000', net: '0', trades: [] }),
    made = { ...RUN.made!, total: '-0.02' },
    head = async (run: AloneRun): Promise<string> => (
      await show(<RunHead run={run} result={result} />),
      box.querySelector('h2')!.textContent!
    );
  expect(await head({ ...RUN, made, closing: true })).toBe('It has lost $0.02 on $1,000.');
  expect(await head({ ...RUN, made })).toBe('It lost $0.02 on $1,000.');
});

// Catches: "can't be read right now", for good, over an idea whose empty account went to a newer one, while its own trades say what it made.
it('says what an older one made from its own trades', async () => {
  const old = { ...RUN, made: null, unread: false },
    result = partial<AloneResult>({ money: '500', net: '-3.2', trades: [] }),
    head = async (run: AloneRun): Promise<string> => (
      await show(<RunHead run={run} result={result} />),
      box.querySelector('h2')!.textContent!
    );
  expect(await head(old)).toBe('It lost $3.20 on $500.');
  // Its own account can't be read, so what stands there may differ from its trades.
  expect(await head({ ...old, unread: true })).toBe('What it made can’t be read right now.');
  expect(await head({ ...old, state: 'running' })).toBe('What it made can’t be read right now.');
});

const Line = ({ money }: { money: AlonePart['money'] }): JSX.Element => <p>{useBeside(plugWith({ money }))}</p>;
// Catches: a total that looks whole while nobody can say what lies with somebody's ideas.
it('says beside the total what may be missing in it', async () => {
  const says = async (money: AlonePart['money']): Promise<string> => (await show(<Line money={money} />), box.textContent!);
  expect(await says(still({ is: 'unknown', why: 'away' }))).toContain('can’t be read right now, so none of it is counted here');
  expect(await says(still(known({ worth: null, trades: true })))).toContain('can’t be read right now');
  expect(await says(still(known(null)))).toBe('');
  expect(await says(LOADING)).toBe('');
});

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
  trust: partial<NonNullable<LabResult['trust']>>({ verdict: 'nothing_against_it' }),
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
