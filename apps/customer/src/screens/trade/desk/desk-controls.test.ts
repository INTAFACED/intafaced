import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The spot desk without the venue on the desk's kit (issue 14012): the look gate's kit check found raw `<button>`s on
// /trade/spot and /trade/spot/BTC-USDT (the chart's Open DOM key, the ticket's links, the markets search), and these
// files held raw controls by `garden/no-raw-control`'s count. Each control is now a kit part (Button, Field, TextField,
// Select, Checkbox, Radio, SearchField), with the same words, roles and the room's own classes.
const FILES = [
  'CancelMany',
  'ChartPanel',
  'ChartTrade',
  'DeadMan',
  'DeskLayout',
  'MarketsPanel',
  'OneClick',
  'OrderBook',
  'OrderFlow',
  'OrderForm',
  'OrderOptions',
  'TickerStrip',
  'VenueChartOrders',
  'VenueConditionalOrders',
  'VenueDeadMan',
  'VenueMarketData',
  'VenueOrderChanges',
  'VenueSideForm',
];

/** The file's code with its comments taken out, so a comment naming a `<button>` is not a control. */
const code = (file: string) =>
  readFileSync(new URL(`./${file}.tsx`, import.meta.url), 'utf8')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

describe('the spot desk draws its controls with the kit (#14012)', () => {
  it.each(FILES)('%s holds no raw button, input, select or text box', (file) => {
    expect(code(file).match(/<(?:button|input|select|textarea)\b[^>]*/g) ?? []).toEqual([]);
  });

  it("the chart's Open DOM key is the kit's Button, keeping its test id and pressed state", () => {
    expect(code('ChartPanel')).toMatch(/<Button\s+tone="bare"[^>]*aria-pressed=\{domOpen === true\}[^>]*data-testid="dk-open-dom"/);
  });

  it("the markets list's search box is the kit's SearchField, named Search markets", () => {
    expect(code('MarketsPanel')).toMatch(/<SearchField\s+label=\{t\('Search markets'\)\}/);
  });
});
