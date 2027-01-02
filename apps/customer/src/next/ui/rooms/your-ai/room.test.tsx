// @vitest-environment happy-dom
/** What the room says of a run comes from the list of runs, and a connection only from the service: on every device the same, whatever this page saw before. */
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Account, Candle, Known, Live, Plug, Who } from '../../../plug.ts';
import type { AlonePart, AloneRun } from '../../../plug/alone.ts';
import type { LabDraft, LabIdea, LabPart, LabResult, LabRow, LabTest } from '../../../plug/lab.ts';
import type { AssistantInbox, AssistantInvite, AssistantJob } from '../../../plug/person.ts';
import type { Connector } from '../../../plug/rooms/ai.ts';
import { sentence } from '../../../base/assistant-sentence.ts';
import { still } from '../../../base/known.ts';
import { labWords } from '../../../base/lab-of.ts';
import { day, HouseIs, hour, useKnown, type House } from '../../columns/kit.tsx';
import { known } from '../../columns/trail.ts';
import { AsksToRun, type HoldTo } from './ask.tsx';
import { commandOf, Connect, follow, isUnwanted } from './connect.tsx';
import { Example, exampleOf } from './first.tsx';
import { Idea, useTests } from './idea.tsx';
import { YourAI } from './laptop.tsx';
import { YourAIPhone } from './phone.tsx';
import { Accounts, Others, othersOf, Runs, Stops, useRoom, whatOf, Why } from './room.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const NOW = Date.parse('2026-12-31T06:00:00Z'),
  ID = '7a1c8a52-5a0f-4a63-9c1e-0b6d1a2f3e4d',
  CODE = 'k'.repeat(43),
  OPEN = 'button';
/** A list that the service changes while the page stands there. */
function said<T>(first: T): Live<T> & { now(value: T): void } {
  let is: Known<T> = { is: 'known', value: first, at: Date.now() };
  const hear = new Set<() => void>();
  return {
    read: () => is,
    watch: (f) => (hear.add(f), () => void hear.delete(f)),
    now: (value) => {
      is = { is: 'known', value, at: Date.now() };
      for (const f of hear) f();
    },
  };
}
const idea = {
    tool: 'test',
    fast: 20,
    slow: 50,
    days: 90,
    rule: 'ema_cross',
    market: 'BTC',
    interval: '1h',
    money: '200',
    order: '50',
    stopPercent: '2',
  } as const,
  limits = {
    tool: 'prepare_run',
    until: '2027-01-02T06:00:00.000Z',
    totalLoss: '10',
    dailyLoss: '5',
    maxLeverage: '1',
    maxOpen: '200',
    ordersPerMinute: 2,
  } as const,
  figures = { from: '2026-12-01', to: '2026-12-02', realCosts: true },
  checked: NonNullable<AssistantJob['checked']> = [
    { ...figures, testId: 'first', kind: 'try', net: '40', trades: 12, verdict: 'nothing_against_it', fallPercent: '2' },
    { ...figures, testId: 'last', kind: 'final', net: '-85', trades: 9, verdict: 'failed_held_back', fallPercent: '12' },
  ],
  job: AssistantJob = { id: ID, pairing: CODE, state: 'open', until: '2026-12-31T12:00:00Z', proposals: [idea, limits], checked },
  ran = (more: Partial<AloneRun>): AloneRun =>
    partial<AloneRun>({
      id: ID,
      name: 'Average cross',
      coin: 'BTC',
      candleMs: 3_600_000,
      state: 'running',
      closing: false,
      leaving: false,
      holds: [],
      each: '50',
      stop: '2',
      test: 'first',
      limits: { open: '200', times: '1', day: '5', total: '10' },
      made: null,
      inAll: null,
      worth: null,
      permission: null,
      ends: null,
      needsThem: false,
      unread: false,
      began: NOW,
      ended: null,
      why: null,
      ownLimit: false,
      byItself: false,
      signals: [],
      ...more,
    }),
  hold: HoldTo = ({ off, go, words }) => (
    <button type="button" disabled={off} onClick={go}>
      {words}
    </button>
  );
const later = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
const shown: (() => void)[] = [];
beforeEach(() => void vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] }));
afterEach(() => {
  for (const close of shown.splice(0)) close();
  vi.useRealTimers();
});
/** One device of theirs. */
function device(of: () => JSX.Element, plug: Partial<Plug> = {}, leave?: House['leave']) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    draw = () =>
      act(async () =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug: partial<Plug>(plug), ...(leave ? { leave } : {}) })}>
            <Shown />
          </HouseIs.Provider>,
        ),
      );
  const Shown = (): JSX.Element => of();
  shown.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return {
    host,
    draw,
    says: () => host.textContent ?? '',
    names: () => [...host.querySelectorAll(OPEN)].map((one) => one.textContent ?? ''),
    press: (name: string) => act(async () => [...host.querySelectorAll(OPEN)].find((one) => one.textContent?.startsWith(name))?.click()),
  };
}

function trading(more: Partial<Plug> = {}) {
  const list = said<{ enabled: boolean; canStart: boolean; jobs: AssistantJob[] }>({ enabled: true, canStart: true, jobs: [job] }),
    runs = said<readonly AloneRun[]>([]),
    start = vi.fn<AlonePart['start']>(async () => ({ is: 'trades', id: ID })),
    decide = vi.fn<AssistantInbox['decide']>(async (input) => ({
      ok: true,
      job: input.action === 'review_run' ? { ...job, reviewedTest: 'first' } : job,
    })),
    inbox: AssistantInbox = { owner: 'u1', now: list, decide },
    test = still({
      is: 'known' as const,
      at: NOW,
      value: partial<LabTest>({
        id: 'first',
        name: 'Average cross',
        coin: 'BTC',
        step: '1h',
        asRun: { open: [], stop: '2', target: null, each: '50' },
        state: { is: 'done', result: partial<LabResult>({}) },
        says: [],
      }),
    }),
    lab = partial<LabPart>({ test: () => test }),
    stop = vi.fn<AlonePart['stop']>(async () => ({ ok: true })),
    bringBack = vi.fn<AlonePart['bringBack']>(async () => ({ ok: true, amount: '200' })),
    alone = partial<AlonePart>({
      runs,
      start,
      stop,
      bringBack,
      begun: () => null,
      result: () => still({ is: 'loading' }),
      free: still({ is: 'known', at: NOW, value: [] }),
    }),
    plug = partial<Plug>({
      alone,
      lab,
      person: partial<NonNullable<Plug['person']>>({
        keys: still({ is: 'known', at: NOW, value: { assistant: inbox, list: [], most: null, permissions: [] } }),
      }),
      account: still({ is: 'loading' }),
      markets: still({ is: 'loading' }),
      ...more,
    });
  const Page = (): JSX.Element => {
    const room = useRoom(plug, ''),
      one = room.job;
    if (!one) return <Accounts room={room} />;
    const what = whatOf(room, one, 'first');
    return (
      <>
        <Runs room={room} job={one} lab={lab} phone={false} />
        <Stops entry={room.entry} alone={room.alone} />
        <output>{room.run}</output>
        {what.asks ? (
          <AsksToRun
            {...{ inbox, lab, alone, idea, limits, hold }}
            job={one}
            testId="first"
            again={what.again}
            refused={what.refused}
            stands={!!room.entry}
          />
        ) : null}
      </>
    );
  };
  return { list, runs, plug, start, stop, bringBack, decide, open: () => device(Page, plug) };
}

it('finds the money on a new device after the transfer but before the final signature, and lets the owner return it', async () => {
  const { list, runs, open, stop, bringBack, start } = trading();
  const entry = ran({ state: 'waiting', worth: '200', began: null });
  list.now({ enabled: true, canStart: true, jobs: [{ ...job, reviewedTest: 'first' }] });
  runs.now([entry]);
  const fresh = open();
  await fresh.draw();
  expect(fresh.says()).toContain('$200');
  expect(fresh.says()).toContain('in its account');
  await fresh.press('Take it back');
  expect(stop).toHaveBeenCalledWith(ID, true);
  expect(bringBack).toHaveBeenCalledWith(ID);
  expect(start).not.toHaveBeenCalled();
});

// Catches: an example a phone can only look at, and one that leads to a Lab that doesn't run.
it('takes the example to the Lab, where one runs', async () => {
  const leave = vi.fn<NonNullable<House['leave']>>(),
    plug = (name: string): Partial<Plug> => ({
      lab: partial<LabPart>({}),
      nextDoor: still({ is: 'known', at: NOW, value: [{ name }] }),
      candles: () => ({ ...still({ is: 'loading' as const }), older: async () => false }),
    }),
    phone = device(() => <Example phone />, plug('lab'), leave);
  await phone.draw();
  await phone.press('ETH');
  await phone.press('Backtest this idea');
  expect(leave.mock.calls).toEqual([[{ room: 'lab' }]]);
  expect(labWords.read()).toBe(sentence(exampleOf('ETH')));
  labWords.say('');
  const without = device(() => <Example phone />, plug('bank'), leave);
  await without.draw();
  expect(without.names().join()).not.toContain('Backtest this idea');
});

it('keeps the funded trading account visible after the job leaves the inbox', async () => {
  const { list, runs, open, stop, bringBack } = trading();
  const id = '12345678-1234-8123-9234-123456789abc';
  list.now({ enabled: true, canStart: true, jobs: [] });
  runs.now([ran({ id, state: 'waiting', worth: '200', began: null })]);
  const fresh = open();
  await fresh.draw();
  expect(fresh.says()).toContain('$200.00 in its account');
  await fresh.press('Take it back');
  expect(stop).toHaveBeenCalledWith(id, true);
  expect(bringBack).toHaveBeenCalledWith(id);
});

// Catches: "$499.628866 in its account" directly above "Bring its $499.62 back" (#21626).
it('says what lies in an account in cents, as its button does, and names none that holds less than a cent', async () => {
  const { list, runs, open } = trading(),
    id = (n: number) => `1234567${n}-1234-8123-9234-123456789abc`;
  list.now({ enabled: true, canStart: true, jobs: [] });
  runs.now([
    ran({ id: id(1), worth: '500.162708' }),
    ran({ id: id(2), state: 'over', ended: NOW, worth: '499.628866' }),
    // What stays behind once the whole cents came back.
    ran({ id: id(3), name: 'Emptied', state: 'over', ended: NOW, worth: '0.008866' }),
  ]);
  const page = open();
  await page.draw();
  expect(page.says()).toContain('Automated trading active. $500.16 in its account.');
  expect(page.says()).toContain('Strategy stopped. $499.62 in its account.');
  expect(page.names()).toContain('Withdraw its $499.62');
  expect(page.says()).not.toContain('Emptied');
  await act(async () => runs.now([ran({ id: id(1), state: 'waiting', worth: '199.999999', began: null })]));
  expect(page.says()).toContain('$199.99 in its account');
  expect(page.names()).toContain('Take it back');
});

it('shows both figures anew, and lets a loss trade only after a second press', async () => {
  const { start, decide, open } = trading(),
    laptop = open();
  await laptop.draw();
  await laptop.press('Review trading limits');
  expect(decide.mock.calls.map(([input]) => input.action)).toEqual(['check_run']);
  expect(start).not.toHaveBeenCalled();
  expect(laptop.says()).toContain('Net loss in this period.');
  await laptop.press('Hold to start trading anyway');
  expect(decide).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'review_run', acknowledged: ['last'] }));
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ id: ID, accepts: 'failed_held_back' }), expect.any(Function));
});

// Catches: "Whether it trades can't be read" for good, on every device, about a start that was turned down before anything moved (#21631).
it('says on every device that a refused start didn’t begin, and why', async () => {
  const { list, runs, start, decide, open } = trading(),
    words = 'Your open trades can spare up to 2239.85 USDC.',
    at = '2026-12-31T06:00:00.000Z',
    laptop = open();
  start.mockResolvedValue({ is: 'no', words, begun: false });
  // The service, as it answers: the yes stays, and the refusal stands beside it.
  decide.mockImplementation(async (input) => {
    if (input.action === 'review_run') list.now({ enabled: true, canStart: true, jobs: [{ ...job, reviewedTest: 'first' }] });
    if (input.action === 'start_refused')
      list.now({ enabled: true, canStart: true, jobs: [{ ...job, reviewedTest: 'first', refused: { at, words: input.words } }] });
    return { ok: true, job: input.action === 'review_run' ? { ...job, reviewedTest: 'first' } : job };
  });
  await laptop.draw();
  await laptop.press('Review trading limits');
  await laptop.press('Hold to start trading anyway');
  expect(decide).toHaveBeenLastCalledWith({ action: 'start_refused', id: ID, testId: 'first', words });
  const phone = open();
  await phone.draw();
  for (const one of [laptop, phone]) {
    expect(one.host.querySelector('output')?.textContent).toBe('not_started');
    expect(one.says()).not.toContain('can’t be read');
    expect(one.says().split(words)).toHaveLength(2);
  }
  expect(phone.says()).toContain('Strategy didn’t start');
  expect(phone.names()).toContain('Review trading limits');
  // Another device had begun it all the same: its run leads, and the refusal of this one says nothing about it.
  await act(async () => runs.now([ran({ state: 'waiting', worth: '200', began: null })]));
  expect(phone.host.querySelector('output')?.textContent).toBe('waiting');
  expect(phone.says()).not.toContain('Strategy didn’t start');
  expect(phone.says()).toContain('$200');
});
// Catches: a yes to more money than there is. The exchange turns the move down, and that start is over for good.
it('asks for no yes while less can go to it than it gets, and says how much there is', async () => {
  const account = (withdrawable: string) =>
      partial<Plug>({ account: still({ is: 'known' as const, at: NOW, value: partial<Account>({ free: withdrawable, withdrawable }) }) }),
    little = trading(account('199.99')),
    laptop = little.open();
  await laptop.draw();
  expect(laptop.says()).toContain('You have $199.99 free. Starting requires $200 available.');
  expect(laptop.names()).not.toContain('Review trading limits');
  // Its money lies in its own account already, so what is free elsewhere says nothing.
  await act(async () => {
    little.list.now({ enabled: true, canStart: true, jobs: [{ ...job, reviewedTest: 'first' }] });
    little.runs.now([ran({ state: 'waiting', worth: '200', began: null })]);
  });
  expect(laptop.says()).not.toContain('it can’t begin');
  const enough = trading(account('200')).open();
  await enough.draw();
  expect(enough.names()).toContain('Review trading limits');
});
it('says why a start that is over never traded', async () => {
  const { list, runs, open } = trading(),
    words = 'The exchange turned it down.',
    phone = open();
  list.now({
    enabled: true,
    canStart: true,
    jobs: [{ ...job, reviewedTest: 'first', refused: { at: '2026-12-31T06:00:00.000Z', words } }],
  });
  runs.now([ran({ state: 'over', began: null, ended: NOW, worth: '0' })]);
  await phone.draw();
  expect(phone.says()).toContain('It never traded.');
  expect(phone.says()).toContain(words);
});
it('says nothing of a refusal where something of the start stands, or nobody knows', async () => {
  for (const answer of [
    { is: 'no', words: 'Not now.', begun: true },
    { is: 'unanswered', words: 'No answer came.' },
    { is: 'trades', id: ID },
  ] as const) {
    const { start, decide, open } = trading(),
      laptop = open();
    start.mockResolvedValue(answer);
    await laptop.draw();
    await laptop.press('Review trading limits');
    await laptop.press('Hold to start trading anyway');
    expect(start).toHaveBeenCalledTimes(1);
    expect(decide.mock.calls.map(([input]) => input.action)).not.toContain('start_refused');
  }
});

// Catches: a device that goes on saying that it runs, or offers it anew, after it stopped.
it('says that a run stopped on the device that started it and on every other, and offers it on none', async () => {
  const { list, runs, open } = trading(),
    laptop = open();
  await laptop.draw();
  await laptop.press('Review trading limits');
  await laptop.press('Hold to start trading anyway');
  expect(laptop.says()).toContain('Strategy starting');
  await act(async () => {
    list.now({ enabled: true, canStart: true, jobs: [{ ...job, reviewedTest: 'first', ownerSawStart: true }] });
    runs.now([ran({})]);
  });
  expect(laptop.host.querySelector('output')?.textContent).toBe('running');
  expect(laptop.says()).not.toContain('Strategy starting');
  const over = {
    ...job,
    reviewedTest: 'first',
    ownerSawStart: true,
    stopped: {
      at: '2026-12-31T06:00:00.000Z',
      reason: 'daily_loss' as const,
      exposure: { at: '2026-12-31T06:00:00.000Z', state: 'closed' as const },
    },
  };
  await act(async () => {
    list.now({ enabled: true, canStart: true, jobs: [over] });
    runs.now([ran({ state: 'over', ended: NOW, why: 'It reached its limit for a day.' })]);
  });
  const phone = open();
  await phone.draw();
  for (const one of [laptop, phone]) {
    expect(one.host.querySelector('output')?.textContent).toBe('closed');
    expect(one.says()).not.toMatch(/Strategy starting|Automated trading active|Running/);
    expect(one.names().filter((name) => /Review trading limits|Hold to|Review again/.test(name))).toEqual([]);
  }
  // Its list can't show it any more: what the service wrote down about its end stands there, and still nothing to start.
  await act(async () => runs.now([]));
  for (const one of [laptop, phone]) {
    expect(one.says()).toContain('Stopped because the strategy reached its daily loss limit.');
    expect(one.names().filter((name) => /Review trading limits|Hold to|Review again/.test(name))).toEqual([]);
  }
});
// Catches: "Strategy starting" for as long as the page stands, where nothing ever showed up.
it('stops saying that it begins once the list had time to show it', async () => {
  const { list, open } = trading(),
    laptop = open();
  await laptop.draw();
  await laptop.press('Review trading limits');
  await laptop.press('Hold to start trading anyway');
  expect(laptop.says()).toContain('Strategy starting');
  await act(async () => list.now({ enabled: true, canStart: true, jobs: [{ ...job, reviewedTest: 'first' }] }));
  await later(25_000);
  expect(laptop.says()).not.toContain('Strategy starting');
});

// Catches: "Test the first day" a second time over a test that runs already, or is done, after the page was loaded anew.
function testing(testProgress: NonNullable<AssistantJob['testProgress']>, going: boolean) {
  const { checked: _, ...fresh } = job,
    begun: AssistantJob = { ...fresh, testProgress },
    now = said(begun),
    from = NOW - 90 * 86_400_000,
    ideas = said<readonly LabIdea[]>([]),
    goes = said(going),
    decide = vi.fn<AssistantInbox['decide']>(async () => ({ ok: true, job: begun })),
    confirm = vi.fn<LabPart['confirm']>(() => new Promise(() => undefined)),
    reads = still<never>({ is: 'loading' }),
    rows = still({
      is: 'known' as const,
      at: NOW,
      value: ['other', 'first'].map((id) => partial<LabRow>({ id, kind: 'try', state: 'running' })),
    }),
    // The newest has another stop, and the Lab calls both by the same name.
    of = (id: string, words: string) =>
      still({
        is: 'known' as const,
        at: NOW,
        value: partial<LabTest>({ id, idea: 'i1', from, words, says: ['Buys', words], state: { is: 'running' } as LabTest['state'] }),
      }),
    runs = new Map([
      ['other', of('other', 'its words, stop at 9%')],
      ['first', of('first', 'its words')],
    ]),
    lab = partial<LabPart>({
      ideas,
      goes,
      waits: still({ is: 'known', at: NOW, value: null }),
      tests: () => rows,
      test: (id) => runs.get(id) ?? reads,
      confirm,
    }),
    engine = partial<Connector>({
      sentence: () => 'its words',
      read: async () => ({
        ok: true,
        draft: partial<LabDraft>({
          id: 'd1',
          name: 'Its words',
          coin: 'BTC',
          step: '1h',
          until: NOW,
          says: ['Buys', 'its words'],
          notes: [],
          rates: null,
        }),
      }),
    }),
    inbox = partial<AssistantInbox>({ decide }),
    prices = partial<ReturnType<Plug['candles']>>({ ...reads, older: async () => false }),
    Page = (): JSX.Element => {
      const one = useKnown(now) ?? begun,
        tests = useTests(one);
      return <Idea {...{ engine, inbox, lab, idea, tests }} job={one} run="not_started" phone={false} />;
    },
    laptop = device(Page, partial<Plug>({ candles: () => prices })),
    start = (): HTMLButtonElement | undefined =>
      [...laptop.host.querySelectorAll('button')].find((one) => one.textContent?.startsWith('Test the first')),
    /** The Lab's list as it is read now, with its idea in it. `days`: how many it covers, up to the last whole day it had. */
    made = (days = 90, until = NOW) =>
      act(async () =>
        ideas.now([
          partial<LabIdea>({
            id: 'i1',
            name: 'Its words',
            coin: 'BTC',
            step: '1h',
            from: until - days * 86_400_000,
            until: until - 9,
            kept: partial<LabIdea['kept']>({ until }),
          }),
        ]),
      ),
    stage = (to: NonNullable<AssistantJob['testProgress']>) => act(async () => now.now({ ...begun, testProgress: to }));
  return { begun, ideas, goes, decide, confirm, laptop, start, made, stage };
}
it('finds a test again that was begun before the page was loaded, and starts it once', async () => {
  const { begun, goes, decide, confirm, laptop, start, made } = testing('waiting_for_lab', true);
  await laptop.draw();
  expect(laptop.says()).toContain('Starting the backtest.');
  expect(start()?.disabled).toBe(true);
  // It didn't go on, and there is nothing of it: only then it may begin anew.
  await act(async () => goes.now(false));
  // Its test may have begun in that moment, and the lists are being read.
  expect(laptop.says()).not.toContain('no answer');
  expect(start()?.disabled).toBe(true);
  await later(5_000);
  expect(laptop.says()).toContain('the Lab has no result');
  expect(start()?.disabled).toBe(false);
  await made();
  expect(laptop.says()).toContain('The result appears here.');
  expect(start()).toBeUndefined();
  expect(decide).toHaveBeenCalledExactlyOnceWith({ action: 'progress', id: begun.id, stage: 'awaiting_share' });
  expect(confirm).not.toHaveBeenCalled();
});

// Catches: "the Lab has no result" over a finished test that was begun just after midnight UTC: the Lab left out the day that had only just ended (#23045).
it('finds a test again that the Lab stored a day short, and takes none of another length for it', async () => {
  const day = 86_400_000;
  for (const other of [88, 91, 60]) {
    const { laptop, start, made } = testing('awaiting_share', false);
    await laptop.draw();
    await made(other, NOW - day);
    await later(65_000);
    expect(laptop.says()).toContain('the Lab has no result');
    expect(start()?.disabled).toBe(false);
  }
  const { confirm, laptop, start, made } = testing('awaiting_share', false);
  await laptop.draw();
  await made(89, NOW - day);
  expect(laptop.says()).toContain('The result appears here.');
  expect(start()).toBeUndefined();
  expect(confirm).not.toHaveBeenCalled();
});

// Catches: "the Lab has no result", with a button that starts it again, on a second device while the first still waits for its prices (#21551).
it('says on another device that the test still waits, and shows its answer there by itself', async () => {
  const { ideas, decide, confirm, laptop, start, made, stage } = testing('waiting_for_lab', false);
  await laptop.draw();
  for (const read of [0, 60_000]) {
    await later(read);
    await act(async () => ideas.now([]));
    expect(laptop.says()).toContain('This test is waiting for the Lab on the device where you started it.');
    expect(laptop.says()).not.toContain('no answer');
    expect(start()).toBeUndefined();
  }
  // It has its test now, and the list of ideas here is from before that.
  await later(5_000);
  await stage('awaiting_share');
  expect(laptop.says()).toContain('Checking the Lab…');
  expect(start()?.disabled).toBe(true);
  await later(50_000);
  expect(laptop.says()).toContain('Checking the Lab…');
  await made();
  expect(laptop.says()).toContain('The result appears here.');
  expect(decide).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});
it('offers a new start on another device only once the Lab refused it, or after a second press', async () => {
  const { confirm, laptop, start, stage } = testing('waiting_for_lab', false);
  await laptop.draw();
  // The page that waited may be closed for good.
  await laptop.press('Start it here instead');
  expect(laptop.says()).toContain('can count as another try');
  expect(confirm).not.toHaveBeenCalled();
  await laptop.press('Cancel');
  expect(laptop.says()).not.toContain('another try');
  await stage('needs_owner');
  expect(laptop.says()).toContain('You can start it again.');
  expect(start()?.disabled).toBe(false);
  await stage('waiting_for_lab');
  await laptop.press('Start it here instead');
  await laptop.press('Start it here now');
  expect(confirm).toHaveBeenCalledTimes(1);
});

// Catches: "Looking for it in the Lab" for as long as the page stands, where the idea was put away in the Lab.
it('stops looking for a test that the Lab doesn’t have, once its lists were read again', async () => {
  const { laptop, start } = testing('awaiting_share', false);
  await laptop.draw();
  expect(start()?.disabled).toBe(true);
  await later(65_000);
  expect(laptop.says()).toContain('the Lab has no result');
  expect(start()?.disabled).toBe(false);
});

// Catches: "You have already seen what happened on some of these days" as the only answer, over a button that gives it again for ever (#21633).
it('tests an idea on days they have seen before without a final check, after it said so', async () => {
  const { decide, confirm, laptop, start, begun, stage } = testing('needs_owner', false),
    day = 86_400_000,
    from = NOW - 90 * day;
  await laptop.draw();
  await later(65_000);
  confirm.mockResolvedValueOnce({ ok: false, words: 'You have already seen them.', seen: true });
  await act(async () => start()?.click());
  expect(confirm).toHaveBeenLastCalledWith('d1', { days: { from, until: NOW } });
  expect(laptop.says()).toContain('you have already seen some of the last 27 days of BTC');
  expect(laptop.says()).toContain('For a final check, ask your assistant for an idea in a market you haven’t tested.');
  expect(laptop.says()).not.toContain('Hidden for a final check');
  expect(laptop.says()).not.toContain('You can start it again.');
  expect(start()).toBeUndefined();
  // The service hears of that no a moment later. Until then nothing was started that anybody looks for or waits for.
  await stage('waiting_for_lab');
  expect(laptop.says()).not.toMatch(/You started this test before|still waits for the Lab/);
  expect(laptop.names()).toContain('Test without a final check');
  // Another idea of theirs may keep days closed among the first ones. That is still asked, and what they were told before still holds.
  confirm.mockResolvedValueOnce({ ok: false, words: 'It would lose them.', loses: [{ id: 'older', name: 'Older', idea: null }] });
  await laptop.press('Test without a final check');
  const unkept = { days: { from, until: NOW - 27 * day }, nothingKept: true };
  expect(confirm).toHaveBeenLastCalledWith('d1', unkept);
  await laptop.press('Remove final check and test');
  expect(confirm).toHaveBeenLastCalledWith('d1', { ...unkept, givesUp: ['older'] });
  expect(decide).toHaveBeenCalledWith({ action: 'progress', id: begun.id, stage: 'needs_owner' });
  // On any other page it is found by those days, and never promises some that can be opened.
  const other = testing('awaiting_share', false);
  await other.laptop.draw();
  expect(other.start()?.disabled).toBe(true);
  await act(async () =>
    other.ideas.now([
      partial<LabIdea>({
        id: 'i1',
        name: 'Its words',
        coin: 'BTC',
        step: '1h',
        from,
        until: NOW - 27 * day,
        kept: { from: NOW - 27 * day, until: NOW - 27 * day, state: 'none', openedAt: null },
      }),
    ]),
  );
  expect(other.laptop.says()).toContain('The result appears here.');
  expect(other.laptop.says()).toContain('No final check: already seen');
  expect(other.laptop.says()).not.toContain('Closed');
});
// Catches: "Open the last 27 days" where nothing is left to open, and "Nobody has looked at them yet" beside the yes to a run.
it.each([true, false])('offers the closed days only while they are closed: %s', async (closed) => {
  const { checked: all, ...rest } = job,
    why = 'No days were set aside for this one.',
    { reviewedTest: _, ...fresh } = { ...rest, checked: all!.slice(0, 1) } as AssistantJob,
    result = partial<LabResult>({
      net: '40',
      netPercent: '20',
      start: '200',
      end: '240',
      gross: '41',
      held: '3',
      fallPercent: '-2',
      trades: 12,
      won: 7,
      costs: { fee: '1', app: '0', spread: '0', slips: '0', late: '0', funding: '0' },
      line: [],
      hold: null,
      list: [],
      trust: {
        verdict: closed ? 'nothing_against_it' : 'not_known',
        says: 'It made $40 after costs.',
        checks: closed ? [] : [{ name: 'unseen_days', state: 'not_known', says: why }],
        luckIn100: 2,
        realCosts: true,
      },
    }),
    test = still({
      is: 'known' as const,
      at: NOW,
      value: partial<LabTest>({
        id: 'first',
        idea: 'i1',
        kind: 'try',
        name: 'Average cross',
        coin: 'BTC',
        step: '1h',
        from: NOW - 90 * 86_400_000,
        until: NOW - 27 * 86_400_000,
        asRun: { stop: '2', target: null, open: [], each: '50' },
        madeUp: false,
        says: [],
        words: null,
        state: { is: 'done', result },
      }),
    }),
    none = still<never>({ is: 'loading' }),
    lab = partial<LabPart>({ test: (id) => (id === 'first' ? test : none), tests: () => none, ideas: none }),
    inbox = partial<AssistantInbox>({ decide: async () => ({ ok: true, job: fresh }) }),
    engine = partial<Connector>({}),
    Page = (): JSX.Element => (
      <>
        <Idea {...{ engine, inbox, lab, idea }} job={fresh} tests={useTests(fresh)} run="not_started" phone={false} />
        <AsksToRun {...{ inbox, lab, idea, limits, hold }} job={fresh} alone={partial<AlonePart>({})} testId="first" again={false} />
      </>
    ),
    laptop = device(Page);
  await laptop.draw();
  await laptop.press('Review trading limits');
  expect(laptop.names().includes('Reveal the last 27 days')).toBe(closed);
  expect([...laptop.host.querySelectorAll('.ai-path li')].map((one) => one.textContent)).toEqual(
    closed ? ['Idea', 'First test', 'Hidden days', 'Trades'] : ['Idea', 'First test', 'Trades'],
  );
  expect(laptop.host.querySelector('.ai-path .now')?.textContent).toBe(closed ? 'Hidden days' : 'Trades');
  expect(laptop.says().includes('Last 27 days not yet checked')).toBe(closed);
  expect(laptop.says().split(why)).toHaveLength(closed ? 1 : 3);
});

// Catches: an empty "Before" after a disconnected assistant's run was stopped, so nobody finds how it ended.
it('keeps a job that traded in the list after it was disconnected, and nothing of one that never did', () => {
  const over: AssistantJob = { ...job, state: 'ended', proposals: [] },
    stopped = { at: '2026-12-31T06:00:00.000Z', reason: 'user_stop' as const },
    of = (one: AssistantJob) => othersOf({ jobs: [one], job: undefined, now: NOW, runOf: () => 'closed' }).length;
  expect(of({ ...over, stopped })).toBe(1);
  expect(of({ ...over, ownerSawStart: true })).toBe(1);
  expect(of(over)).toBe(0);
});

it('distinguishes drafts from trading permission and a payment from a draft', async () => {
  const page = device(() => <Why />);
  await page.draw();
  expect(page.says()).toContain('A draft can’t trade.');
  expect(page.says()).toContain('Confirm the amount, limits and end time.');
  expect(page.says()).toContain('Start a strategy, change it or increase its allocation without your approval');
  expect(page.says()).toContain('Send payments, sign transactions or access other account data');
});

// Catches: a run that goes on after "Disconnect only" and shows the later date of the exchange as its end (#21576).
it.each([
  ['laptop', YourAI],
  ['phone', YourAIPhone],
])('says when a run ends by itself also after its assistant was disconnected (%s)', async (_, Page) => {
  const { list, runs, plug } = trading(),
    ends = Date.parse(limits.until),
    agreed = `Scheduled stop on ${day(ends)} at ${hour(ends)}.`,
    until = Date.parse('2027-03-31T06:00:00Z'),
    lab = partial<LabPart>({ test: () => still({ is: 'loading' }) }),
    props = partial<ComponentProps<typeof YourAI>>({ plug: { ...plug, lab }, engine: partial<Connector>({}), at: '', to: vi.fn() });
  runs.now([ran({ ends, permission: { until, over: false, renews: false } })]);
  list.now({ enabled: true, canStart: true, jobs: [{ ...job, reviewedTest: 'first', ownerSawStart: true }] });
  const page = device(() => <Page {...props} />, plug);
  await page.draw();
  expect(page.says()).toContain(agreed);
  // The service empties what the assistant wrote down once it is disconnected.
  await act(async () =>
    list.now({ enabled: true, canStart: true, jobs: [{ ...job, state: 'ended', proposals: [], ownerSawStart: true }] }),
  );
  expect(page.says()).toContain('Automated trading active');
  expect(page.says()).toContain(agreed);
  expect(page.says()).not.toContain('The exchange lets it trade until');
});

// Catches: two requests that end 59 seconds apart and read the same, so nobody can tell which end they agree to (#23027).
it.each([
  ['laptop', YourAI],
  ['phone', YourAIPhone],
])('tells ends seconds apart from each other, in the request and while it runs (%s)', async (_, Page) => {
  const { list, runs, plug } = trading(),
    lab = partial<LabPart>({ test: () => still({ is: 'loading' }) }),
    props = partial<ComponentProps<typeof YourAI>>({ plug: { ...plug, lab }, engine: partial<Connector>({}), at: '', to: vi.fn() }),
    page = device(() => <Page {...props} />, plug),
    read: string[] = [];
  await page.draw();
  for (const [until, seconds] of [
    ['2027-01-02T06:00:00Z', ''],
    ['2027-01-02T06:00:59Z', ':59'],
    ['2027-01-02T06:01:00Z', ''],
    ['2027-01-02T06:01:01Z', ':01'],
  ] as const) {
    const at = Date.parse(until),
      says = `${day(at)} at ${hour(at)}${seconds}`,
      asks: AssistantJob = { ...job, proposals: [idea, { ...limits, until }] };
    await act(async () => {
      runs.now([]);
      list.now({ enabled: true, canStart: false, jobs: [asks] });
    });
    const end = [...page.host.querySelectorAll('.ai-allows > div')].find((one) => one.querySelector('dt')?.textContent === 'End time');
    expect(end?.querySelector('dd')?.textContent).toBe(says);
    read.push(says);
    await act(async () => {
      runs.now([ran({ ends: at })]);
      list.now({ enabled: true, canStart: true, jobs: [{ ...asks, reviewedTest: 'first', ownerSawStart: true }] });
    });
    expect(page.says()).toContain(`Scheduled stop on ${says}.`);
  }
  expect(new Set(read).size).toBe(4);
});

// Catches: "Whether it trades can't be read" under Before, for good, about a start that was taken back before it could trade (#21554).
it('says under Before that a start which never traded is over, also when only its assistant was disconnected', async () => {
  const { list, runs, plug } = trading(),
    ended: AssistantJob = { id: ID, pairing: CODE, state: 'ended', until: job.until, proposals: [] },
    never = ran({ state: 'over', began: null, ended: NOW, worth: '100' }),
    to = vi.fn();
  list.now({ enabled: true, canStart: true, jobs: [ended] });
  runs.now([never]);
  const laptop = device(() => {
    const room = useRoom(plug, '');
    return (
      <>
        <output>{room.job?.id ?? 'none'}</output>
        <Others room={room} to={to} />
      </>
    );
  }, plug);
  await laptop.draw();
  expect(laptop.host.querySelector('output')?.textContent).toBe('none');
  expect(laptop.says()).toContain('Average cross');
  expect(laptop.says()).toContain('Ended without trades · Balance $100.00');
  await act(async () => runs.now([{ ...never, worth: '0' }]));
  expect(laptop.says()).toContain('Ended without trades · No funds remaining');
  expect(laptop.says()).not.toContain('can’t be read');
  await laptop.press('A');
  expect(to).toHaveBeenCalledWith(ID);
});

/** A hundred days of prices, one every four hours. */
const prices = partial<ReturnType<Plug['candles']>>({
    ...still({
      is: 'known' as const,
      at: NOW,
      value: Array.from({ length: 600 }, (_, i) => ({ t: NOW - (600 - i) * 14_400_000, o: 100, h: 109, l: 99, c: 100 + (i % 9), v: 1 })),
    }),
    older: async () => false,
  }),
  nothing = partial<ReturnType<Plug['candles']>>({ ...still({ is: 'unknown' as const, why: 'no such market' }), older: async () => false }),
  // As the exchange: it knows its own names only, and a coin alone isn't one (#21634 asked for "SOL", and no line was ever drawn).
  forMarket: Plug['candles'] = (market) => (market.endsWith('-PERP') ? prices : nothing),
  candles = vi.fn<Plug['candles']>(forMarket);
function connecting() {
  const list = said<{ enabled: boolean; invite?: AssistantInvite; jobs: AssistantJob[] }>({ enabled: true, jobs: [] }),
    save = vi.fn(),
    way = vi.fn<Connector['way']>(async () => 'open'),
    begin = vi.fn<Connector['begin']>(async () => ({ id: ID, file: 'intafaced-7a1c8a52.mjs', save })),
    decide = vi.fn<AssistantInbox['decide']>(async () => ({ ok: true, job: null })),
    inbox: AssistantInbox = { owner: 'u1', now: list, decide },
    engine = partial<Connector>({
      matching: (invite, pairing) => (invite === ID && pairing === CODE ? 'abacus ember fjord gravel lagoon otter' : 'wrong'),
      way,
      begin,
    }),
    done = vi.fn(),
    more: Pick<ComponentProps<typeof Connect>, 'inbox' | 'engine' | 'refuse' | 'done'> = { inbox, engine, refuse: vi.fn(), done },
    plug = partial<Plug>({
      who: still({ is: 'known', at: NOW, value: partial<Who>({ as: 'person' }) }),
      person: partial<NonNullable<Plug['person']>>({
        keys: still({ is: 'known', at: NOW, value: { assistant: inbox, list: [], most: null, permissions: [] } }),
      }),
      account: still({ is: 'loading' }),
      markets: still({ is: 'loading' }),
      candles,
    });
  return {
    list,
    save,
    way,
    begin,
    decide,
    done,
    waits: (pairing: string | null = null) =>
      act(async () => list.now({ enabled: true, jobs: [], invite: { id: ID, until: new Date(NOW + 300_000).toISOString(), pairing } })),
    open: (phone = false) => device(() => <Connect {...more} phone={phone} />),
    /** The whole room, where this page makes way for the connection as soon as it stands in the list. */
    room: (phone: boolean) => {
      const Room = phone ? YourAIPhone : YourAI;
      return device(() => <Room {...{ plug, engine }} at="" to={vi.fn()} door={vi.fn()} />, plug);
    },
  };
}
const words = (host: HTMLElement) => [...host.querySelectorAll('.ai-words li')].map((one) => one.textContent);

// Catches: a sentence to copy that asks for something else than the rule beside it, and an example that sounds as if somebody had tested it.
it.each([false, true])('shows somebody new one thing to ask for, on the real prices of the open days alone (phone: %s)', async (phone) => {
  const one = connecting().room(phone);
  await one.draw();
  expect(one.host.querySelectorAll('.ai-days svg')).toHaveLength(1);
  expect(one.host.querySelector('.ai-days .closed svg')).toBeNull();
  await one.press('SOL');
  expect(candles).toHaveBeenLastCalledWith('SOL-PERP', '4h');
  expect(one.host.querySelectorAll('.ai-days svg')).toHaveLength(1);
  const rule = one.host.querySelector('.ai-rule')?.textContent ?? '',
    ask = one.host.querySelector('.ai-example q')?.textContent ?? '';
  for (const [asked, shows] of [
    ['buy SOL', 'Buys SOL'],
    ['10-hour average crosses above the 50-hour', 'when the 10 SMA crosses above the 50'],
    ['when it crosses back or 2% below', 'when it crosses back, or 2% below'],
    ['$50 a trade', 'Uses $50'],
    ['with $500', 'of $500'],
  ] as const) {
    expect(ask).toContain(asked);
    expect(rule).toContain(shows);
  }
  expect(one.host.querySelector('.ai-example')?.textContent).not.toMatch(/made|lost|\+|%\s*a trade/);
});
// Catches: no price line where the older prices came before the first fresh answer and were dropped, as on a second visit.
it('asks for the older prices again until the line reaches back to the first day', async () => {
  const all = known(prices.read()) ?? [],
    now = said<readonly Candle[]>(all.slice(-240)),
    older = vi.fn(async () => {
      if (older.mock.calls.length > 1) now.now(all);
      return true;
    });
  const kept = partial<ReturnType<Plug['candles']>>({ ...now, older });
  candles.mockImplementation(() => kept);
  const one = connecting().room(false);
  await one.draw();
  await act(async () => undefined);
  expect(older).toHaveBeenCalledTimes(2);
  expect(one.host.querySelectorAll('.ai-days svg')).toHaveLength(1);
  candles.mockImplementation(forMarket);
});
it('saves a file, gives the line that starts it, and connects only what shows the six words', async () => {
  const { save, decide, done, waits, open } = connecting(),
    laptop = open();
  await laptop.draw();
  await laptop.press('Connect your assistant');
  expect(save).toHaveBeenCalledTimes(1);
  await waits();
  expect(laptop.says()).toContain(commandOf('intafaced-7a1c8a52.mjs'));
  expect(laptop.says()).not.toContain('They match');
  await waits(CODE);
  expect(words(laptop.host)).toEqual(['abacus', 'ember', 'fjord', 'gravel', 'lagoon', 'otter']);
  expect(decide).not.toHaveBeenCalled();
  await laptop.press('They match');
  expect(decide).toHaveBeenCalledWith({ action: 'pair', pairing: CODE, invite: ID, until: new Date(NOW + 3_600_000).toISOString() });
  expect(done).toHaveBeenCalledTimes(1);
});
// Catches: a file for an assistant that can never get through, because a sign-in only a browser passes stands in front of this address (#21597).
it('says that no assistant gets through to this address, and makes no file for one', async () => {
  for (const phone of [false, true]) {
    const { way, begin, open } = connecting();
    way.mockResolvedValue('shut');
    const one = open(phone);
    await one.draw();
    expect(one.says()).toContain('Assistants can’t connect at this address');
    expect(one.says()).not.toContain('Open this page on the computer');
    expect(one.names()).toEqual([]);
    expect(begin).not.toHaveBeenCalled();
  }
});
it('asks again at the press where nobody could say, and goes on unless the way is shut', async () => {
  const { way, begin, save, open } = connecting(),
    laptop = open();
  way.mockResolvedValue('unread');
  await laptop.draw();
  expect(laptop.names()).toContain('Connect your assistant');
  way.mockResolvedValue('shut');
  await laptop.press('Connect your assistant');
  expect(begin).not.toHaveBeenCalled();
  expect(laptop.says()).toContain('Assistants can’t connect at this address');
  const other = connecting(),
    unread = other.open();
  other.way.mockResolvedValue('unread');
  await unread.draw();
  await unread.press('Connect your assistant');
  expect(other.save).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});
it('shows the same six words on the phone', async () => {
  const { waits, open } = connecting(),
    phone = open(true);
  await phone.draw();
  await waits();
  expect(phone.says()).toContain('Connection started on your computer');
  await waits(CODE);
  expect(words(phone.host)).toHaveLength(6);
});
// Catches: "Not connected" that only cleared this page, while a reload or the phone still offered to connect it.
it('says that nothing is connected only after the service ended that invitation, and then no device offers it', async () => {
  const { list, decide, waits, open } = connecting(),
    laptop = open();
  await laptop.draw();
  await waits(CODE);
  let answer: (reply: Awaited<ReturnType<AssistantInbox['decide']>>) => void = () => undefined;
  decide.mockImplementationOnce(() => new Promise((tell) => void (answer = tell)));
  await laptop.press('They don’t');
  expect(decide.mock.calls).toEqual([[{ action: 'cancel_invite', id: ID }]]);
  expect(laptop.says()).not.toContain('Not connected');
  expect(laptop.host.querySelectorAll('button:not(:disabled)')).toHaveLength(3);
  await act(async () => answer({ ok: true, job: null }));
  expect(laptop.says()).toContain('Not connected');
  expect(laptop.names().some((name) => name.startsWith('They match'))).toBe(false);
  await act(async () => list.now({ enabled: true, jobs: [] }));
  const phone = open(true);
  await phone.draw();
  for (const one of [laptop, phone]) expect(words(one.host)).toEqual([]);
});
it.each([
  ['unavailable', 'We couldn’t confirm that this connection is off'],
  ['changed', 'The assistant connected'],
] as const)('never says “Not connected” where the service answers “%s”', async (reason, words) => {
  const { decide, waits, open } = connecting(),
    laptop = open();
  await laptop.draw();
  await waits(CODE);
  decide.mockResolvedValueOnce({ ok: false, reason });
  await laptop.press('They don’t');
  expect(laptop.says()).toContain(words);
  expect(laptop.says()).not.toContain('Not connected');
  expect(laptop.names()).toContain('They don’t');
});
it('offers a new file once the five minutes are over', async () => {
  const { waits, open } = connecting(),
    laptop = open();
  await laptop.draw();
  await laptop.press('Connect your assistant');
  await waits(CODE);
  expect(laptop.says()).toContain('They match');
  await later(301_000);
  expect(laptop.says()).not.toContain('They match');
  expect(laptop.names()).toContain('Create a new file');
});
// Catches: "The five minutes for that file are over" on the laptop, beside an older warning, after the phone said that the words differ (#21566).
it('says that a connection was ended elsewhere, and not that its time ran out', async () => {
  const { list, decide, waits, open } = connecting(),
    laptop = open(),
    phone = open(true);
  await laptop.draw();
  await phone.draw();
  await laptop.press('Connect your assistant');
  await waits(CODE);
  decide.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
  await laptop.press('They don’t');
  expect(laptop.says()).toContain('We couldn’t confirm that this connection is off');
  await later(60_000);
  await phone.press('They don’t');
  await act(async () => list.now({ enabled: true, jobs: [] }));
  // It stays so after the five minutes, too.
  for (const passes of [0, 300_000]) {
    await later(passes);
    expect(laptop.says()).toContain('Not connected. This connection was ended');
    expect(laptop.says()).not.toMatch(/five minutes|couldn’t confirm|Two steps/);
    expect(laptop.names()).toEqual(['Create a new file']);
    expect(phone.says()).toContain('Not connected. Something else answered');
  }
  // What was said of the old one doesn't stand beside the words of the next.
  const next = { id: ID.replace('7a1c', '8b2d'), until: new Date(Date.now() + 300_000).toISOString(), pairing: CODE };
  await act(async () => list.now({ enabled: true, jobs: [], invite: next }));
  for (const one of [laptop, phone]) {
    expect(one.names()).toContain('They don’t');
    expect(one.says()).not.toContain('Not connected');
  }
});
it('says that it was connected on another device, and neither that it is off nor that its time ran out', async () => {
  const { list, waits, open } = connecting(),
    laptop = open();
  await laptop.draw();
  await laptop.press('Connect your assistant');
  await waits(CODE);
  await act(async () => list.now({ enabled: true, jobs: [job] }));
  expect(laptop.says()).toContain('The assistant connected');
  expect(laptop.says()).not.toMatch(/five minutes|Not connected/);
});
// Catches: "It's connected. Now tell it what you want" and not a word more, right after they said that the words differ (#21575).
it.each([
  ['laptop', 'the answer comes first', false, ['changed', 'list']],
  ['laptop', 'the list comes first', false, ['list', 'changed']],
  ['laptop', 'the answer is lost', false, ['unavailable', 'list']],
  ['phone', 'the answer comes first', true, ['changed', 'list']],
  ['phone', 'the list comes first', true, ['list', 'changed']],
] as const)('says on the %s that what they refused was connected meanwhile, where %s', async (_, __, phone, order) => {
  const { list, decide, waits, room } = connecting(),
    here = room(phone),
    fresh: AssistantJob = { id: ID, pairing: CODE, state: 'open', until: job.until, proposals: [] };
  await here.draw();
  await waits(CODE);
  let answer: (reply: Awaited<ReturnType<AssistantInbox['decide']>>) => void = () => undefined;
  decide.mockImplementationOnce(() => new Promise((tell) => void (answer = tell)));
  await here.press('They don’t');
  for (const next of order)
    await act(async () => (next === 'list' ? list.now({ enabled: true, jobs: [fresh] }) : answer({ ok: false, reason: next })));
  const warning = () => here.host.querySelector('[role=alert]')?.textContent ?? '';
  expect(here.says()).toContain('Connected.');
  expect(warning()).toContain('The assistant connected');
  expect(warning()).toContain('press “Disconnect” under “Permissions”');
  expect(here.names()).toContain('Disconnect');
  expect(here.host.querySelector('[aria-label="Permissions"]')).not.toBeNull();
  // It stays until that connection is off, and goes with it.
  await later(60_000);
  expect(warning()).toContain('The assistant connected');
  await here.press('Disconnect');
  expect(decide).toHaveBeenLastCalledWith({ action: 'end', id: ID });
  await act(async () => list.now({ enabled: true, jobs: [{ ...fresh, state: 'ended' }] }));
  expect(here.says()).not.toContain('The assistant connected');
});
it('says nothing of the kind over a connection that nobody refused, or that they made after a refusal', async () => {
  const { list, decide, waits, room } = connecting(),
    here = room(false),
    fresh: AssistantJob = { id: ID, pairing: CODE, state: 'open', until: job.until, proposals: [] };
  await here.draw();
  await waits(CODE);
  await act(async () => list.now({ enabled: true, jobs: [fresh] }));
  expect(here.says()).toContain('Connected.');
  expect(here.host.querySelector('[role=alert]')).toBeNull();
  await act(async () => list.now({ enabled: true, jobs: [] }));
  await waits(CODE);
  decide.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
  await here.press('They don’t');
  await here.press('They match');
  await act(async () => list.now({ enabled: true, jobs: [fresh] }));
  expect(here.says()).toContain('Connected.');
  expect(here.host.querySelector('[role=alert]')).toBeNull();
});
it('knows a refused connection by its key, and by its being new where the key hadn’t come yet', () => {
  const other = { ...job, id: 'other', pairing: 'o'.repeat(43) };
  expect(isUnwanted(job, { pairing: CODE, beside: [] }, NOW)).toBe(true);
  expect(isUnwanted(other, { pairing: CODE, beside: [] }, NOW)).toBe(false);
  expect(isUnwanted(job, { pairing: null, beside: ['other'] }, NOW)).toBe(true);
  expect(isUnwanted(other, { pairing: null, beside: ['other'] }, NOW)).toBe(false);
  expect(isUnwanted(job, null, NOW)).toBe(false);
});
it('says that the time ran out where it did, also when the service took it from the list first', async () => {
  const { list, waits, open } = connecting(),
    laptop = open();
  await laptop.draw();
  await laptop.press('Connect your assistant');
  await waits(CODE);
  await later(299_000);
  await act(async () => list.now({ enabled: true, jobs: [] }));
  expect(laptop.says()).toContain('The file expired after five minutes.');
  expect(laptop.says()).not.toContain('was ended');
});
it('says nothing of an end while the list can’t be read', () => {
  const was = { id: ID, ends: NOW + 300_000, made: null, beside: [], over: null };
  expect(follow(was, { is: 'unknown', why: '' }, NOW + 60_000)).toBe(was);
  expect(follow(was, { is: 'unknown', why: '' }, NOW + 300_000)?.over).toBe('time');
});
it('writes one line that any assistant can start, with nothing secret in it', () => {
  expect(commandOf('intafaced-7a1c8a52.mjs')).toBe('node "$HOME/Downloads/intafaced-7a1c8a52.mjs"');
});
