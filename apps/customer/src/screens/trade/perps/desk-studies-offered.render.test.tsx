// @vitest-environment happy-dom
// On the perp desk, Volume delta and Volume profile read the house exchange's tape (`/trades/BTC-PERP`,
// 404: it lists no venue market) and drew nothing; Open interest and On-chain were listed and refuse on every venue
// market; and a refused study said why only under Manage. The venue's tape here is its own, as a recording answered it
// played back through the venue server's own adapter, never written by hand.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { venuePrintSchema, type VenuePrint } from '@intafaced/contracts/trade-venue-door';
import { HyperliquidTestnetUserVenue, parseRecording, replayRecording } from '@intafaced/venue-hyperliquid';
import { encodeVenueWire } from '@intafaced/venue-contracts';
import type { Candle } from '../../../data/types';
import type { DeskMarket } from '../desk/market';
import type { ChartHost } from '../../charts/chart-host';
import { FEATURESETS } from '../../charts/featureset';
import { computeStudy } from '../../charts/studies/compute';
import { EMPTY_STORE, addStudy, type StudyStore } from '../../charts/studies/model';
import type { StudyKind } from '../../charts/studies/catalogue';

const houseTape = vi.hoisted(() => ({ reads: 0, answer: { status: 'refused', code: 'trade.bad_symbol' } }));
vi.mock('../../../features/session/session', () => ({ useSession: () => ({ userId: 'u1', api: {} }) }));
// The house exchange's tape: the desk must never read it for a venue market.
vi.mock('../../charts/studies/data', async (original) => ({
  ...(await original<typeof import('../../charts/studies/data')>()),
  useTape: () => {
    houseTape.reads += 1;
    return houseTape.answer;
  },
}));
import { StudiesBar } from '../../charts/studies/StudiesBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Made {
  pane: number;
  data: Array<{ time: number; value?: number }>;
  removed: boolean;
}

function fakeHost(): { host: ChartHost; made: Made[] } {
  const made: Made[] = [];
  const chart = {
    addSeries(def: unknown, opts: Record<string, unknown>, pane = 0) {
      const s = {
        pane,
        data: [] as Made['data'],
        removed: false,
        setData(data: Made['data']) {
          this.data = data;
        },
        seriesType: () => (def === 'HistogramSeries' ? 'Histogram' : 'Line'),
        options: () => opts,
        applyOptions: () => undefined,
      };
      made.push(s);
      return s;
    },
    removeSeries(s: Made) {
      s.removed = true;
    },
    panes: () => [],
    removePane: () => undefined,
    // The studies keep the same candles in view across a redraw: they read and set the visible range.
    timeScale: () => ({ getVisibleLogicalRange: () => null, setVisibleLogicalRange: () => undefined }),
    subscribeCrosshairMove: () => undefined,
    unsubscribeCrosshairMove: () => undefined,
  };
  const host: ChartHost = {
    lib: { LineSeries: 'LineSeries', HistogramSeries: 'HistogramSeries' },
    chart,
    main: {},
    element: document.createElement('div'),
    tickSize: '1',
    symbol: 'BTC-PERP',
  } as never;
  return { host, made };
}

const STEP = 900_000; // 15 minutes, in ms
const market: DeskMarket = {
  symbol: 'BTC-PERP',
  base: 'BTC',
  quote: 'USDC',
  tickSize: '1',
  lotSize: '0.00001',
  minAmount: '0.00001',
  minCost: '10',
  open: true,
  state: 'OPEN',
};

let prints: VenuePrint[];
beforeAll(async () => {
  // From the customer app's folder, where its tests run.
  const file = join(process.cwd(), '..', '..', 'packages', 'venue-hyperliquid', 'recordings', 'frozen-2026-12-04-J-derivatives-01.json');
  const recording = parseRecording(JSON.parse(readFileSync(file, 'utf8')));
  const venue = new HyperliquidTestnetUserVenue({
    appEnv: 'test',
    fetch: replayRecording(recording, { trader: '0x1111111111111111111111111111111111111111' }),
  });
  const read = await venue.trades('BTC-PERP', 30);
  prints = z.array(venuePrintSchema).parse(JSON.parse(JSON.stringify(encodeVenueWire(read.value))));
});
/** TEST bars at 15 minutes over one day from 00:15 UTC: no whole prior UTC day is loaded, so Pivot points refuses. */
const START = Date.UTC(2026, 11, 3, 0, 15);
const bars: Candle[] = Array.from({ length: 96 }, (_, i) => {
  const c = String(54_000 + (i % 10));
  return { t: START + i * STEP, o: c, h: String(54_100 + (i % 10)), l: String(53_900 + (i % 10)), c, v: '1', filled: false };
});
/** The perp desk's left-out studies (`studiesLeftOut`), read by name so this file loads on code that has none. */
const LEFT_OUT = Reflect.get(FEATURESETS['perp-desk'], 'studiesLeftOut') as readonly StudyKind[] | undefined;
/** The props this file gives the desk's studies beyond the bar's own. */
const deskOnly: Record<string, unknown> = { leftOut: LEFT_OUT };
const noteOf = (row: object): string | null => (Reflect.get(row, 'note') as string | null | undefined) ?? null;

let el: HTMLDivElement;
let root: Root;
let fake: ReturnType<typeof fakeHost>;
beforeEach(() => {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  fake = fakeHost();
  houseTape.reads = 0;
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

async function render(store: StudyStore) {
  await act(async () =>
    root.render(
      <StudiesBar
        host={fake.host}
        market={market}
        interval="15m"
        bars={bars}
        workbench="perp-desk"
        account={{ store, change: () => undefined }}
        {...deskOnly}
        menu={{
          managing: false,
          rows: (studies, add) => (
            <ul data-testid="rows">
              {studies.map((s) => (
                <li key={s.id} data-row={s.name}>
                  {s.name}
                  {noteOf(s) ? <span> {noteOf(s)}</span> : null}
                </li>
              ))}
              <li>
                <button type="button" onClick={add}>
                  Add indicator
                </button>
              </li>
            </ul>
          ),
        }}
      />,
    ),
  );
}

const row = (name: string) => el.querySelector(`[data-row="${name}"]`)?.textContent ?? '';

describe('the perp desk offers only the studies its venue markets have data for', () => {
  it("the venue's public tape is its newest prints, under a minute of trading: no whole bar for the volume studies", () => {
    expect(prints.length).toBeGreaterThan(0);
    expect(prints.length).toBeLessThanOrEqual(10);
    const times = prints.map((p) => Date.parse(p.tradedAt));
    expect(Math.max(...times) - Math.min(...times)).toBeLessThan(60_000);
    // Even at one minute, the shortest interval, Volume delta has no whole bar to count from that tape.
    const newest = Math.floor(Math.max(...times) / 60_000) * 60_000;
    const minuteBars = Array.from({ length: 60 }, (_, i) => ({ ...bars[0]!, t: newest - (59 - i) * 60_000 }));
    const tape = prints.flatMap((p) =>
      p.takerSide === null ? [] : [{ t: Date.parse(p.tradedAt), side: p.takerSide, amount: p.amount, price: p.price }],
    );
    const result = computeStudy(addStudy(EMPTY_STORE, 'volume-delta').studies[0]!, {
      symbol: market.symbol,
      interval: '1m',
      bars: minuteBars,
      tickSize: market.tickSize,
      lotSize: market.lotSize,
      higher: {},
      tape: { status: 'ready', data: tape, asOf: 0 },
      percent: false,
    });
    expect(result).toMatchObject({ status: 'refused', reason: 'tapeWindow' });
    expect(LEFT_OUT).toEqual(expect.arrayContaining(['volume-delta', 'volume-profile', 'open-interest', 'on-chain']));
  });

  it('the dialog lists Funding rate and leaves out what a venue market has no data for', async () => {
    await render(EMPTY_STORE);
    await act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Add indicator')!.click());
    const listed = document.body.textContent ?? '';
    expect(listed).toContain('Funding rate');
    expect(listed).toContain('Pivot points');
    for (const name of ['Open interest', 'On-chain series', 'Volume profile', 'Volume delta']) expect(listed).not.toContain(name);
  });

  it("a kept study the desk does not offer says so on its row and reads nothing: never the house exchange's tape", async () => {
    await render(addStudy(addStudy(addStudy(EMPTY_STORE, 'open-interest'), 'volume-profile'), 'volume-delta'));
    expect(row('Open interest')).toContain('Not offered on this chart: its market has no such data.');
    expect(row('Volume profile 24')).toContain('Not offered on this chart: its market has no such data.');
    expect(row('Volume delta')).toContain('Not offered on this chart: its market has no such data.');
    expect(houseTape.reads).toBe(0);
    expect(fake.made).toEqual([]);
  });

  it('a refused study gives its reason on its row, with Manage closed', async () => {
    await render(addStudy(EMPTY_STORE, 'pivots'));
    const name = el.querySelector('[data-row]')!.getAttribute('data-row')!;
    expect(row(name)).toContain('The prior day is not whole in the loaded bars.');
  });

  it('a study that draws has no note', async () => {
    await render(addStudy(EMPTY_STORE, 'rsi'));
    expect(row('Relative Strength Index 14')).toBe('Relative Strength Index 14');
    expect(fake.made.some((s) => s.data.some((p) => typeof p.value === 'number'))).toBe(true);
  });
});
