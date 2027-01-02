// @vitest-environment happy-dom
/** A hundred requests in traders' words, typed into the desk's Search as it is: its boxes, its reader of orders and what answers are the real ones. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, Component, useState, type JSX, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Plug } from '../../plug';
import { Bench, Desk } from './boxes/Boxes';
import { DeskBar } from './boxes/DeskBar';
import { searchChart } from './chart-focus';
import { Commands, useDeskReader } from './Commands';
import { Engine, Shell } from './core';
import { HUNDRED } from './hundred.testkit.ts';
import { partial, plug } from './hundred-person.testkit.ts';

/** Noon, late in a month: stopping for today means until the morning when it is night, and on the first of a month nothing is closed in it yet. Their trades
 * count back from this moment, so it stands before they are made. */
vi.hoisted(() => void vi.setSystemTime(new Date(2026, 11, 31, 12)));

vi.mock('./parts/index', async () => {
  const { KINDS } = await import('./boxes/kinds.ts');
  return {
    default: Object.entries(KINDS)
      .filter(([kind]) => kind !== 'strip')
      .map(([kind, one]) => ({ kind, ...one, first: undefined, view: () => <section data-panel={kind} /> })),
  };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const broke: string[] = [];
let root: Root,
  look: (text: string | null) => void = () => {};
function Opened(props: { initial: string } & ReturnType<typeof useDeskReader>) {
  const [chart] = useState(searchChart);
  return <Commands {...props} chart={chart} />;
}
function Search({ text }: { text: string | null }) {
  const reader = useDeskReader();
  return text === null ? null : <Opened key={text} initial={text} {...reader} />;
}
/** One request that breaks is one miss, and the next are still asked. */
class Alone extends Component<{ children: ReactNode }, { broke: string | null }> {
  override state = { broke: null };
  static getDerivedStateFromError = (e: Error) => ({ broke: (e.stack ?? e.message).split('\n').slice(0, 3).join(' ') });
  override render() {
    return this.state.broke === null ? this.props.children : <div className="inkbody">BROKE {this.state.broke}</div>;
  }
}
const reads: string[] = [];
const ether = {
  id: 'ETH',
  symbol: 'ETH',
  name: 'Ethereum',
  group: 'crypto',
  main: 'ETH-PERP',
  future: 'ETH-PERP',
  own: null,
  about: null,
  markets: ['ETH-PERP'],
};
const steady = (value: unknown) => {
    const now = { is: 'known', value, at: 0 };
    return { read: () => now, watch: () => () => {} } as never;
  },
  ETHER = steady(ether),
  NONE = steady(null);
const COINS = { ...plug.daily!, assets: steady([ether]), asset: (id: string) => (id.startsWith('ETH') ? ETHER : NONE) };
const WHO: Plug = { ...plug, daily: COINS, real: partial<NonNullable<Plug['real']>>({ read: (address) => void reads.push(address) }) };
function Page(): JSX.Element {
  const [text, open] = useState<string | null>(null);
  look = open;
  const shell = {
    page: 'desk',
    market: 'BTC-PERP',
    connected: true,
    popup: (next: unknown) => next === null && open(null),
    go: () => {},
    review: () => {},
    tell: () => {},
  };
  return (
    <Engine.Provider value={WHO}>
      <Shell.Provider value={shell as never}>
        <Bench>
          <DeskBar />
          <Desk />
          <Alone key={text}>
            <Search text={text} />
          </Alone>
        </Bench>
      </Shell.Provider>
    </Engine.Provider>
  );
}
beforeAll(async () => {
  // The box goes on when one of its lists breaks, and reports it here. A test has to see that.
  vi.stubGlobal('reportError', (e: Error) => broke.push((e.stack ?? e.message).split('\n').slice(0, 3).join(' ')));
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, 'hidePopover', { value() {}, configurable: true });
  HTMLElement.prototype.scrollIntoView ??= () => {};
  vi.spyOn(window, 'matchMedia').mockImplementation(() =>
    partial<MediaQueryList>({ matches: true, addEventListener() {}, removeEventListener() {} }),
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(2400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1200);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(<Page />));
  // Home's own answers come with the first question.
  await import('../glass/stage-told.ts');
});
afterAll(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
});
/** The first thing somebody reads: the heading, the row under Enter, or the answer. */
async function first(text: string): Promise<string> {
  await act(async () => look(null));
  broke.length = 0;
  await act(async () => look(text));
  if (broke[0]) return `BROKE ${broke[0]}`;
  const row = document.querySelector('.inkbody [role=option]'),
    group = document.querySelector('.inkbody [role=group]')?.getAttribute('aria-label');
  const words = (el: Element | null): string => [...(el?.children ?? [])].map((x) => x.textContent).join(' · ') || (el?.textContent ?? '');
  return (row ? `${group ?? 'Answer'}: ${words(row).replace(/^ · /, '')}` : words(document.querySelector('.inkbody')))
    .replace(/\s+/g, ' ')
    .trim();
}

it('holds a hundred of them, and what came after them', () => expect(Object.values(HUNDRED).flat()).toHaveLength(151));
// Catches: nothing found by whoever looks for the reason they wrote beside a trade, or an answer in its place that leads away from the desk.
it('leads to the notes', async () => {
  for (const typed of ['note', 'my notes', 'my setups', 'add a note']) expect(await first(typed), typed).toMatch(/Your notes and setups/);
});
// Catches: the trades somebody made elsewhere, answered with the ones they made here.
it('leads to the trades of a public address, and reads none by itself', async () => {
  const missed: string[] = [];
  for (const typed of [
    'show me my real trades',
    'see my real trades',
    'show me my past trades',
    'my real trades',
    'real trades',
    'my past trades',
    'what did I really make',
    'import my trades',
    'connect my address',
  ]) {
    const said = await first(typed);
    if (!/My real trades/.test(said)) missed.push(`“${typed}” → ${said.slice(0, 170)}`);
  }
  expect(missed).toEqual([]);
  await first(`0x${'a1'.repeat(20)}`);
  expect(document.querySelector('.inkbody')?.textContent).toContain('What this address made and lost');
  expect(reads).toEqual([]);
});
// Catches: a morning in one sentence, read as a trade or as one of its parts.
it('opens one page for a whole morning', async () => {
  expect(await first('set up my morning: ETH and SOL, risk 1%, alert me if BTC breaks yesterday’s high, no trades before 9')).toMatch(
    /^Do: Set up your morning · All of it on one page\. Nothing is set yet/,
  );
});
it.each(Object.entries(HUNDRED))(
  'answers what is asked to %s, and names every miss',
  async (_, asked) => {
    const missed: string[] = [];
    for (const [typed, want] of asked) {
      const said = await first(typed);
      if (!want.test(said)) missed.push(`“${typed}” → ${said.slice(0, 170)}`);
    }
    expect(missed).toEqual([]);
    // A busy machine needs longer, and one part must never run on into the next.
  },
  60_000,
);
