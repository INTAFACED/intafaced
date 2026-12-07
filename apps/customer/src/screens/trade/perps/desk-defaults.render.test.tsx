// @vitest-environment happy-dom
// The desk's settings open at the redesign's defaults: one row for each of the redesign's 48
// settings keys (its state model, `ledger/frontend/state-model.json`, keyed `<page> | <label>`), each read off a fresh
// desk's settings dialog, or carrying the reason our desk has no such setting.
//
// The redesign's default for a key is the value its own settings page is built with, the one its Reset goes back to:
// the page builders in its code (`clone/overlays.js`: APP_DEFAULTS, ORDER_DEFAULTS and the chart pages). The state
// model's recorded `default` is not used: it reads states left by earlier clicks (all three candle parts off, which
// draws no candle; gridlines and alerts off; each open-order kind off), and its pictures (S05 to S07d) show one account's
// own choices (Accessible colours on, every sound on). Two exceptions, where the redesign's switch is wired to nothing
// and what it does contradicts its page: Gridlines starts off there, yet its chart always draws the grid, as every one of
// its pictures does; Snap crosshair to price starts on there, yet its crosshair never snaps, and its Display picture
// (S07a) shows it off. Our chart does what each switch says, so each starts as the redesign draws: gridlines on, snap off.
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskSettingsKey } from './DeskSettings';
import { DeskSettingsProvider, type DeskSettingsRecord, type DeskSettingsValue } from './desk-settings';

vi.mock('../../../features/session/session', () => ({ useSession: () => ({ api: {}, userId: 'u-1' }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Page = 'display' | 'orders' | 'chart-display' | 'chart-price' | 'chart-data' | 'chart-trading';
type Value = boolean | string;
/** How our control for the key reads: a switch, a tick box, a choice (the picked option) or a list (its value). */
type Control = { kind: 'switch' | 'check' | 'choice' | 'select'; id: string };
type Row = { key: string; redesign: Value; page: Page; control: Control; ours?: Value } | { key: string; redesign: Value; reason: string };

const sw = (id: string): Control => ({ kind: 'switch', id });
const check = (id: string): Control => ({ kind: 'check', id });
const choice = (id: string): Control => ({ kind: 'choice', id });
const select = (id: string): Control => ({ kind: 'select', id });

const STOCKS = 'stock trading sessions and hours only; every market on our venue trades all day, every day';
const NO_DAY_TIF =
  'the venue offers no day or 24-hour time in force (GTC, IOC, ALO); a new order starts on the market’s first, unless the person picks one';

/**
 * The 48 keys. `ours` is set only where our desk's value is written differently from the redesign's (a choice's
 * option name); where it is missing, ours must equal the redesign's.
 */
const ROWS: readonly Row[] = [
  // App, Display (S05)
  {
    key: 'settings:app-display | Theme',
    redesign: 'APP_THEME_MODE_DARK',
    page: 'display',
    control: select('perps-settings-theme'),
    ours: 'dark',
  },
  { key: 'settings:app-display | Accessible colors', redesign: false, page: 'display', control: sw('perps-settings-accessible') },
  { key: 'settings:app-display | Sounds › Loading', redesign: true, page: 'display', control: check('perps-settings-sound-loading') },
  { key: 'settings:app-display | Sounds › Trading', redesign: false, page: 'display', control: check('perps-settings-sound-trading') },
  {
    key: 'settings:app-display | Sounds › Session change',
    redesign: true,
    reason: 'a sound when a stock session opens or closes; our markets have no sessions',
  },
  // App, Orders (S06)
  { key: 'settings:app-orders | Equities (long orders) › Time in force', redesign: 'gfd', reason: STOCKS },
  { key: 'settings:app-orders | Equities (long orders) › Trading session', redesign: 'all_day_hours', reason: STOCKS },
  { key: 'settings:app-orders | Equities (short orders) › Time in force', redesign: 'gfd', reason: STOCKS },
  { key: 'settings:app-orders | Equities (short orders) › Trading session', redesign: 'regular_hours', reason: STOCKS },
  { key: 'settings:app-orders | Futures › Time in force', redesign: 'gfd', reason: NO_DAY_TIF },
  { key: 'settings:app-orders | Crypto › Time in force', redesign: 'gfd', reason: NO_DAY_TIF },
  {
    key: 'settings:app-orders | Crypto › Amount Type',
    redesign: 'coin',
    page: 'orders',
    control: select('perps-settings-unit-spot'),
    ours: 'base',
  },
  {
    key: 'settings:app-orders | Options › Time in force',
    redesign: 'gfd',
    reason: 'our option orders take GTC, IOC or FOK; a new one starts on GTC, the nearest to a day order the venue offers',
  },
  { key: 'settings:app-orders | Options › Trading sessionIndex options only › Trading session', redesign: 'regular_hours', reason: STOCKS },
  // Chart, Display (S07a)
  {
    key: 'settings:chart-display | ZOOM_TO_RIGHT_SIDE / ZOOM_TO_CURSOR',
    redesign: 'ZOOM_TO_CURSOR',
    page: 'chart-display',
    control: choice('zoom'),
    ours: 'cursor',
  },
  // The redesign's switch starts on and snaps nothing; its picture shows it off (see the head of this file).
  { key: 'settings:chart-display | Snap crosshair to price', redesign: false, page: 'chart-display', control: sw('snap') },
  {
    key: 'settings:chart-display | Snap crosshair to price › SNAP_CROSSHAIR_TO_PRICE_OPEN / SNAP_CROSSHAIR_TO_PRICE_CLOSE / SNAP_CROSSHAIR_TO_PRICE_OHLC / SNAP_CROSSHAIR_TO_PRICE_HIGH / SNAP_CROSSHAIR_TO_PRICE_LOW',
    redesign: 'SNAP_CROSSHAIR_TO_PRICE_OPEN',
    page: 'chart-display',
    control: choice('snapTo'),
    ours: 'open',
  },
  // The redesign's switch starts off and is wired to nothing; its chart always shows the grid (see the head of this file).
  { key: 'settings:chart-display | Gridlines', redesign: true, page: 'chart-display', control: sw('gridLines') },
  {
    key: 'settings:chart-display | Gridlines › both / vertical / horizontal',
    redesign: 'both',
    page: 'chart-display',
    control: choice('gridMode'),
  },
  { key: 'settings:chart-display | Chart colors › Candle body', redesign: true, page: 'chart-display', control: check('candleBody') },
  { key: 'settings:chart-display | Chart colors › Candle border', redesign: true, page: 'chart-display', control: check('candleBorder') },
  { key: 'settings:chart-display | Chart colors › Candle wicks', redesign: true, page: 'chart-display', control: check('candleWick') },
  { key: 'settings:chart-display | Show alerts', redesign: true, page: 'chart-display', control: sw('alertLevels') },
  // Chart, Price (S07b)
  { key: 'settings:chart-price | on / off', redesign: 'off', page: 'chart-price', control: choice('highLow') },
  { key: 'settings:chart-price | Primary symbol', redesign: true, page: 'chart-price', control: sw('mainMarkers') },
  { key: 'settings:chart-price | Primary symbol › Price line', redesign: true, page: 'chart-price', control: check('mainPriceLine') },
  { key: 'settings:chart-price | Primary symbol › Price label', redesign: true, page: 'chart-price', control: check('mainPriceLabel') },
  { key: 'settings:chart-price | Primary symbol › Ticker', redesign: false, page: 'chart-price', control: check('mainName') },
  { key: 'settings:chart-price | Primary symbol › Bar close countdown', redesign: false, page: 'chart-price', control: check('countdown') },
  { key: 'settings:chart-price | Compared symbols', redesign: true, page: 'chart-price', control: sw('compareMarkers') },
  { key: 'settings:chart-price | Compared symbols › Price line', redesign: false, page: 'chart-price', control: check('comparePriceLine') },
  {
    key: 'settings:chart-price | Compared symbols › Price label',
    redesign: true,
    page: 'chart-price',
    control: check('comparePriceLabel'),
  },
  { key: 'settings:chart-price | Compared symbols › Ticker', redesign: false, page: 'chart-price', control: check('compareName') },
  { key: 'settings:chart-price | Indicators', redesign: false, page: 'chart-price', control: sw('studyMarkers') },
  { key: 'settings:chart-price | Indicators › Last value lines', redesign: false, page: 'chart-price', control: check('studyLastLine') },
  { key: 'settings:chart-price | Indicators › Last value label', redesign: false, page: 'chart-price', control: check('studyLastLabel') },
  // Chart, Data (S07c)
  { key: 'settings:chart-data | Show extended hours data', redesign: true, reason: STOCKS },
  // Chart, Trading (S07d)
  { key: 'settings:chart-trading | Show open orders', redesign: true, page: 'chart-trading', control: sw('openOrders') },
  { key: 'settings:chart-trading | Show open orders › Market', redesign: true, page: 'chart-trading', control: check('orderKinds-market') },
  { key: 'settings:chart-trading | Show open orders › Limit', redesign: true, page: 'chart-trading', control: check('orderKinds-limit') },
  {
    key: 'settings:chart-trading | Show open orders › Stop market',
    redesign: true,
    page: 'chart-trading',
    control: check('orderKinds-stopMarket'),
  },
  {
    key: 'settings:chart-trading | Show open orders › Stop limit',
    redesign: true,
    page: 'chart-trading',
    control: check('orderKinds-stopLimit'),
  },
  {
    key: 'settings:chart-trading | Show open orders › Trailing stop',
    redesign: true,
    page: 'chart-trading',
    control: check('orderKinds-trailingStop'),
  },
  { key: 'settings:chart-trading | Show open positions', redesign: true, page: 'chart-trading', control: sw('openPositions') },
  {
    key: 'settings:chart-trading | SHOW_OPEN_POSITIONS_PRICE / SHOW_OPEN_POSITIONS_PERCENT',
    redesign: 'SHOW_OPEN_POSITIONS_PRICE',
    page: 'chart-trading',
    control: choice('pnlUnit'),
    ours: 'amount',
  },
  {
    key: 'settings:chart-trading | Include option positions on underlying',
    redesign: true,
    reason: 'no option position can be read yet, so the tick stays off and disabled, and its (i) says why',
  },
  { key: 'settings:chart-trading | Stack labels', redesign: true, page: 'chart-trading', control: sw('stackLabels') },
  {
    key: 'settings:chart-trading | Show out-of-view labels',
    redesign: false,
    reason: 'the redesign’s Trading page has no such row: only one recorded state holds it, so there is no default to match',
  },
];

let host: HTMLDivElement;
let root: Root;
let held: DeskSettingsValue;

const layer = createRef<HTMLDivElement>();
const testId = <T extends Element = HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`);

/** A fresh desk: nothing held on the account, nothing kept on this device. */
function openSettings() {
  const record: DeskSettingsRecord = {
    record: { status: 'ready', value: held },
    change: async (update) => {
      held = update(held);
      return { ok: true };
    },
  };
  act(() =>
    root.render(
      <div data-palette="lime-a" className="pd" ref={layer}>
        <DeskSettingsProvider value={record}>
          <DeskSettingsKey container={layer} keyMarket="BTC-PERP" />
        </DeskSettingsProvider>
      </div>,
    ),
  );
  act(() => testId<HTMLButtonElement>('perps-settings-key')!.click());
  act(() => testId<HTMLButtonElement>('perps-menu-settings')!.click());
}

function read({ kind, id }: Control): Value | undefined {
  const chartId = `perps-settings-chart-${id}`;
  if (kind === 'switch') {
    const el = testId(id.startsWith('perps-') ? id : chartId);
    return el ? el.getAttribute('aria-checked') === 'true' : undefined;
  }
  if (kind === 'check') {
    const el = testId<HTMLInputElement>(id.startsWith('perps-') ? id : chartId);
    return el ? el.checked : undefined;
  }
  if (kind === 'choice') return testId(chartId)?.querySelector<HTMLInputElement>('input:checked')?.value;
  return testId(id)?.getAttribute('data-value') ?? undefined;
}

beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  held = {};
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

describe('a fresh desk’s settings open at the redesign’s defaults', () => {
  it('the table names each of the redesign’s 48 settings keys once', () => {
    const keys = ROWS.map((row) => row.key);
    expect(keys).toHaveLength(48);
    expect(new Set(keys).size).toBe(48);
    expect(keys.every((key) => key.startsWith('settings:'))).toBe(true);
  });

  it('every key our desk has reads the redesign’s default; every other key says why it has none', () => {
    openSettings();
    const pages: Page[] = ['display', 'orders', 'chart-display', 'chart-price', 'chart-data', 'chart-trading'];
    const found: string[] = [];
    for (const page of pages) {
      act(() => testId<HTMLButtonElement>(`perps-settings-tab-${page}`)!.click());
      for (const row of ROWS) {
        if (!('page' in row) || row.page !== page) continue;
        found.push(row.key);
        expect({ key: row.key, value: read(row.control) }).toEqual({ key: row.key, value: row.ours ?? row.redesign });
      }
    }
    const matched = ROWS.filter((row) => 'page' in row).map((row) => row.key);
    expect(found).toEqual(expect.arrayContaining(matched));
    expect(found).toHaveLength(matched.length);
    for (const row of ROWS) if ('reason' in row) expect(row.reason.length, row.key).toBeGreaterThan(20);
    expect(held).toEqual({});
  });
});
