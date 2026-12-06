// The chart's drawing settings: each one round-trips through the account's desk settings record, checked by
// the door's own schema as a second device reads it, and each one changes what the chart library is told to draw.
import { describe, expect, it } from 'vitest';
import { DESK_SETTINGS_NAMESPACE, deskSettingsPreferenceSchema } from '@intafaced/contracts/desk-settings-preferences';
import type { Candle } from '../../data/types';
import {
  DEFAULT_CHART_LOOK,
  chartColourToken,
  chartLookOf,
  chartLookOptions,
  compareSeriesLook,
  drawsOrderKind,
  highLowOf,
  mainSeriesLook,
  candleColoursIn,
  orderKindOf,
  pnlPercentOf,
  showsCountdown,
  snapOf,
  studySeriesLook,
  withChartLook,
  withoutChartLook,
  type ChartLook,
} from './chart-look';

const stored = (value: unknown) =>
  deskSettingsPreferenceSchema.parse(JSON.parse(JSON.stringify({ namespace: DESK_SETTINGS_NAMESPACE, version: 7, value }))).value!;

const COLOURS = { up: 'rgb(1, 2, 3)', down: 'rgb(4, 5, 6)' };
const look = (patch: Partial<ChartLook>): ChartLook => ({ ...DEFAULT_CHART_LOOK, ...patch });

/** Every setting, a value that is not its default, and what that value makes the chart draw differently. */
const CASES: Array<{ name: string; patch: Partial<ChartLook>; drawn: (l: ChartLook) => unknown; expected: unknown }> = [
  {
    name: 'zoom',
    patch: { zoom: 'right' },
    drawn: (l) => chartLookOptions(l, true).timeScale,
    expected: { rightBarStaysOnScroll: true },
  },
  { name: 'snap', patch: { snap: true, snapTo: 'close' }, drawn: (l) => snapOf(l, 'bars'), expected: 'close' },
  { name: 'snapTo ohlc', patch: { snap: true, snapTo: 'ohlc' }, drawn: (l) => snapOf(l, 'bars'), expected: 'ohlc' },
  { name: 'snapTo high', patch: { snap: true, snapTo: 'high' }, drawn: (l) => snapOf(l, 'bars'), expected: 'high' },
  { name: 'snapTo low', patch: { snap: true, snapTo: 'low' }, drawn: (l) => snapOf(l, 'bars'), expected: 'low' },
  {
    name: 'gridMode vertical',
    patch: { gridMode: 'vertical' },
    drawn: (l) => chartLookOptions(l, true).grid,
    expected: { vertLines: { visible: true }, horzLines: { visible: false } },
  },
  {
    name: 'gridMode horizontal',
    patch: { gridMode: 'horizontal' },
    drawn: (l) => chartLookOptions(l, true).grid,
    expected: { vertLines: { visible: false }, horzLines: { visible: true } },
  },
  { name: 'mode', patch: { mode: 'line' }, drawn: (l) => chartColourToken(l), expected: '--if-lime' },
  { name: 'lineColour', patch: { mode: 'line', lineColour: 'amber' }, drawn: (l) => chartColourToken(l), expected: '--if-ma-1' },
  { name: 'areaColour', patch: { mode: 'area', areaColour: 'cyan' }, drawn: (l) => chartColourToken(l), expected: '--if-ma-3' },
  { name: 'barColour', patch: { mode: 'bars', barColour: 'white' }, drawn: (l) => chartColourToken(l), expected: '--if-fg' },
  { name: 'highLow', patch: { highLow: true }, drawn: (l) => l.highLow, expected: true },
  {
    name: 'mainMarkers',
    patch: { mainMarkers: false },
    drawn: (l) => mainSeriesLook(l, 'BTC-PERP', null),
    expected: { priceLineVisible: false, lastValueVisible: false, title: '' },
  },
  {
    name: 'mainPriceLine',
    patch: { mainPriceLine: false },
    drawn: (l) => mainSeriesLook(l, 'BTC-PERP', null).priceLineVisible,
    expected: false,
  },
  {
    name: 'mainPriceLabel',
    patch: { mainPriceLabel: false },
    drawn: (l) => mainSeriesLook(l, 'BTC-PERP', null).lastValueVisible,
    expected: false,
  },
  { name: 'mainName', patch: { mainName: true }, drawn: (l) => mainSeriesLook(l, 'BTC-PERP', null).title, expected: 'BTC-PERP' },
  { name: 'countdown', patch: { countdown: true }, drawn: (l) => showsCountdown(l), expected: true },
  {
    name: 'compareMarkers',
    patch: { compareMarkers: false },
    drawn: (l) => compareSeriesLook(l, 'ETH-PERP'),
    expected: { priceLineVisible: false, lastValueVisible: false, title: '' },
  },
  {
    name: 'comparePriceLine',
    patch: { comparePriceLine: true },
    drawn: (l) => compareSeriesLook(l, 'ETH-PERP').priceLineVisible,
    expected: true,
  },
  {
    name: 'comparePriceLabel',
    patch: { comparePriceLabel: false },
    drawn: (l) => compareSeriesLook(l, 'ETH-PERP').lastValueVisible,
    expected: false,
  },
  { name: 'compareName', patch: { compareName: true }, drawn: (l) => compareSeriesLook(l, 'ETH-PERP').title, expected: 'ETH-PERP' },
  {
    name: 'studyMarkers',
    patch: { studyMarkers: true, studyLastLabel: true },
    drawn: (l) => studySeriesLook(l),
    expected: { priceLineVisible: false, lastValueVisible: true },
  },
  {
    name: 'studyLastLine',
    patch: { studyMarkers: true, studyLastLine: true },
    drawn: (l) => studySeriesLook(l).priceLineVisible,
    expected: true,
  },
  {
    name: 'studyLastLabel',
    patch: { studyLastLabel: true },
    drawn: (l) => studySeriesLook({ ...l, studyMarkers: true }).lastValueVisible,
    expected: true,
  },
  { name: 'openOrders', patch: { openOrders: false }, drawn: (l) => drawsOrderKind(l, 'limit'), expected: false },
  {
    name: 'orderKinds',
    patch: { orderKinds: { ...DEFAULT_CHART_LOOK.orderKinds, stopLimit: false } },
    drawn: (l) => [drawsOrderKind(l, 'stopLimit'), drawsOrderKind(l, 'stopMarket')],
    expected: [false, true],
  },
  { name: 'openPositions', patch: { openPositions: false }, drawn: (l) => l.openPositions, expected: false },
  { name: 'optionOrders', patch: { optionOrders: false }, drawn: (l) => l.optionOrders, expected: false },
  { name: 'optionPositions', patch: { optionPositions: false }, drawn: (l) => l.optionPositions, expected: false },
  { name: 'pnlUnit', patch: { pnlUnit: 'percent' }, drawn: (l) => l.pnlUnit, expected: 'percent' },
  { name: 'stackLabels', patch: { stackLabels: false }, drawn: (l) => l.stackLabels, expected: false },
  {
    name: 'candleBody',
    patch: { candleBody: false },
    drawn: (l) => mainSeriesLook(l, 'BTC-PERP', COLOURS),
    expected: expect.objectContaining({ upColor: 'transparent', downColor: 'transparent' }),
  },
  {
    name: 'candleBorder',
    patch: { candleBorder: false },
    drawn: (l) => mainSeriesLook(l, 'BTC-PERP', COLOURS).borderVisible,
    expected: false,
  },
  { name: 'candleWick', patch: { candleWick: false }, drawn: (l) => mainSeriesLook(l, 'BTC-PERP', COLOURS).wickVisible, expected: false },
  {
    name: 'candleColours',
    patch: {
      candleColours: {
        ...DEFAULT_CHART_LOOK.candleColours,
        body: { up: 'cyan', down: 'pink' },
        wick: { up: 'white', down: 'down' },
      },
    },
    drawn: (l) => mainSeriesLook(l, 'BTC-PERP', { ...COLOURS, parts: candleColoursIn(l, (token) => `var(${token})`, false) }),
    expected: expect.objectContaining({
      upColor: 'var(--if-ma-3)',
      downColor: 'var(--if-ma-2)',
      borderUpColor: 'var(--if-up)',
      wickUpColor: 'var(--if-fg)',
      wickDownColor: 'var(--if-down)',
    }),
  },
];

describe('each chart drawing setting', () => {
  it.each(CASES)('$name round-trips through the account and changes what the chart draws', ({ patch, drawn, expected }) => {
    const kept = stored(withChartLook({ orders: { perpetual: { timeInForce: 'GTC' } }, chart: { gridLines: false } }, patch));
    const read = chartLookOf(kept);
    expect(read).toEqual(look(patch));
    expect(kept.orders).toEqual({ perpetual: { timeInForce: 'GTC' } });
    expect(kept.chart?.gridLines).toBe(false);
    expect(drawn(read)).toEqual(expected);
    expect(drawn(DEFAULT_CHART_LOOK)).not.toEqual(expected);
  });

  it('covers every setting the account keeps', () => {
    const named = new Set(CASES.flatMap((c) => Object.keys(c.patch)));
    expect([...named].sort()).toEqual(Object.keys(DEFAULT_CHART_LOOK).sort());
  });

  it('reads an empty record, or none, as the chart drawn by default', () => {
    expect(chartLookOf({})).toEqual(DEFAULT_CHART_LOOK);
    expect(chartLookOf(stored(null) ?? {})).toEqual(DEFAULT_CHART_LOOK);
    expect(chartLookOptions(DEFAULT_CHART_LOOK, true)).toEqual({
      crosshair: { mode: 0 },
      grid: { vertLines: { visible: true }, horzLines: { visible: true } },
      timeScale: { rightBarStaysOnScroll: false },
    });
    expect(mainSeriesLook(DEFAULT_CHART_LOOK, 'BTC-PERP', COLOURS)).toEqual({
      priceLineVisible: true,
      lastValueVisible: true,
      title: '',
      upColor: COLOURS.up,
      downColor: COLOURS.down,
      borderVisible: true,
      borderUpColor: COLOURS.up,
      borderDownColor: COLOURS.down,
      wickVisible: true,
    });
  });

  it('starts as the redesign does: unticking the candle body leaves hollow outlines, not bare wicks (#13058)', () => {
    expect(mainSeriesLook(look({ candleBody: false }), 'BTC-PERP', COLOURS)).toEqual(
      expect.objectContaining({ upColor: 'transparent', downColor: 'transparent', borderVisible: true, wickVisible: true }),
    );
    expect(compareSeriesLook(DEFAULT_CHART_LOOK, 'ETH-PERP').title).toBe('');
    expect(studySeriesLook(look({ studyMarkers: true })).lastValueVisible).toBe(false);
  });

  it('an order kind set alone keeps the other kinds the account holds', () => {
    const one = stored(withChartLook({}, { orderKinds: { market: false } }));
    const two = stored(withChartLook(one, { orderKinds: { limit: false } }));
    expect(two.chart?.orderKinds).toEqual({ market: false, limit: false });
    expect(chartLookOf(two).orderKinds).toEqual({ market: false, limit: false, stopMarket: true, stopLimit: true, trailingStop: true });
  });

  it("a page's reset forgets its settings and keeps the others", () => {
    const set = stored(withChartLook({}, { zoom: 'right', highLow: true, orderKinds: { limit: false } }));
    const reset = stored(withoutChartLook(set, ['zoom', 'orderKinds']));
    expect(chartLookOf(reset)).toEqual(look({ highLow: true }));
  });

  it('the door refuses a value outside its list and an unknown setting', () => {
    const at = (chart: unknown) => () => stored({ chart });
    expect(at({ snapTo: 'middle' })).toThrow();
    expect(at({ gridMode: 'diagonal' })).toThrow();
    expect(at({ zoom: 'left' })).toThrow();
    expect(at({ pnlUnit: 'bps' })).toThrow();
    expect(at({ orderKinds: { iceberg: true } })).toThrow();
    expect(at({ candleColour: 'red' })).toThrow();
    expect(at({ highLow: 'yes' })).toThrow();
  });
});

describe('what the settings are drawn from', () => {
  const bar = (h: string, l: string): Candle => ({ t: 0, o: l, h, l, c: h, v: '1', filled: false });

  it('high and low are the highest high and the lowest low, as the venue wrote them', () => {
    expect(highLowOf([bar('60100.5', '59000'), bar('60200', '58999.75'), bar('60150', '59100')])).toEqual({
      high: '60200',
      low: '58999.75',
    });
    expect(highLowOf([])).toBeNull();
  });

  it('a line series has only its value: every snap target snaps there', () => {
    for (const snapTo of ['open', 'high', 'low', 'ohlc', 'close'] as const) {
      expect(snapOf(look({ snap: true, snapTo }), 'line')).toBe('value');
      expect(chartLookOptions(look({ snap: true, snapTo }), true).crosshair, 'the library magnet stays off').toEqual({ mode: 0 });
    }
    expect(snapOf(look({ snap: false, snapTo: 'ohlc' }), 'bars')).toBeNull();
  });

  it('gridlines off draws none in any direction', () => {
    expect(chartLookOptions(look({ gridMode: 'vertical' }), false).grid).toEqual({
      vertLines: { visible: false },
      horzLines: { visible: false },
    });
  });

  it("names each open order's kind from its type and trigger", () => {
    expect(orderKindOf({ type: 'limit' })).toBe('limit');
    expect(orderKindOf({ type: 'market' })).toBe('market');
    expect(orderKindOf({ type: 'market', trigger: { role: 'stop_loss' } })).toBe('stopMarket');
    expect(orderKindOf({ type: 'limit', trigger: { role: 'take_profit' } })).toBe('stopLimit');
    expect(orderKindOf({ type: 'stop_limit' })).toBe('stopLimit');
    expect(orderKindOf({ type: 'trailing_stop' })).toBe('trailingStop');
  });

  it("writes the open P&L as a percent of the entry value, to two places, and none when it can't be known", () => {
    expect(pnlPercentOf('500', '96000', '0.5')).toBe('1.04');
    expect(pnlPercentOf('-500', '96000', '-0.5')).toBe('-1.04');
    expect(pnlPercentOf('0', '96000', '1')).toBe('0.00');
    expect(pnlPercentOf(null, '96000', '1')).toBeNull();
    expect(pnlPercentOf('5', '0', '1')).toBeNull();
  });
});

describe('candle colours (#12903)', () => {
  const read = (token: string) => `var(${token})`;
  const picked = (body: { up: string; down: string }) => chartLookOf(stored(withChartLook({}, { candleColours: { body } as never })));

  it('draws the app’s own up and down by default', () => {
    expect(candleColoursIn(DEFAULT_CHART_LOOK, read, false).body).toEqual({ up: 'var(--if-up)', down: 'var(--if-down)' });
  });

  it('keeps the accessible pair while Accessible colours is on, whatever was picked', () => {
    const l = picked({ up: 'cyan', down: 'pink' });
    expect(candleColoursIn(l, read, false).body).toEqual({ up: 'var(--if-ma-3)', down: 'var(--if-ma-2)' });
    expect(candleColoursIn(l, read, true).body).toEqual({ up: 'var(--if-up)', down: 'var(--if-down)' });
  });

  it('never reads a pair whose up and down are the same: that part keeps its default', () => {
    expect(picked({ up: 'lime', down: 'lime' }).candleColours.body).toEqual({ up: 'up', down: 'down' });
    expect(picked({ up: 'down', down: 'down' }).candleColours.body).toEqual({ up: 'up', down: 'down' });
  });
});
