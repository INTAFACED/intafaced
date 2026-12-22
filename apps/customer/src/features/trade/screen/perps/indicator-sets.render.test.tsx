// @vitest-environment happy-dom
import { chartTemplatesValueSchema } from '@intafaced/contracts/chart-templates-preferences';
import { deskSettingsValueSchema } from '@intafaced/contracts/desk-settings-preferences';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_STORE, addStudy, type ChartTemplatesValue, type StudyStore } from '../../../charts';
import { TestSessionProvider } from '../../../session';
import type { DeskMarket } from '../desk/market';
import { DeskChartTools } from './DeskChartTools';
import { studiesOf } from './desk-chart-record';
import { DeskSettingsProvider, useDeskSettings, type DeskSettingsValue } from './desk-settings';
import { withSet, withStart } from './indicator-sets';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.useFakeTimers({ now: new Date('2026-06-01T12:00:00Z'), toFake: ['Date'] });

const { session, kept } = vi.hoisted(() => {
  const kept: Record<string, { version: number; value: unknown }> = {};
  const call = async (_record: unknown, input: { namespace: string; value?: unknown; ifVersion?: number }) => {
    const one = (kept[input.namespace] ??= { version: 0, value: null });
    if (input.ifVersion === undefined) return { ok: true, data: { namespace: input.namespace, ...one } };
    one.value = JSON.parse(JSON.stringify(input.value));
    one.version += 1;
    return { ok: true, data: { namespace: input.namespace, ...one, outcome: 'stored' } };
  };
  return { kept, session: { api: { call, rest: () => new Promise(() => undefined) }, userId: 'u-1' as string | null } };
});
vi.mock('@intafaced/ui/product', async (original) => ({
  ...(await original<typeof import('@intafaced/ui/product')>()),
  useAppProduct: () => 'desktop',
}));

const market: DeskMarket = {
  symbol: 'BTC-PERP',
  base: 'BTC',
  quote: 'USDC',
  tickSize: '1',
  lotSize: '0.001',
  minAmount: null,
  minCost: null,
  open: true,
  state: 'OPEN',
};
const settings = () => deskSettingsValueSchema.parse(kept['trade.desk.settings']!.value);
const sets = () => chartTemplatesValueSchema.parse(kept['charts.templates']!.value).templates;

function Chart({ id, shown = true }: { id: string; shown?: boolean }) {
  const layer = useRef<HTMLDivElement>(null);
  const own = useRef({ id, claim: () => ({ id }) });
  return (
    <DeskChartTools
      idPrefix={id}
      root={layer}
      host={null}
      bars={[]}
      market={market}
      markets={[market]}
      interval="1h"
      open={shown ? { id: 'studies', at: {} } : null}
      onClose={() => undefined}
      own={own.current}
    />
  );
}
function Desk({ chart }: { chart: string }) {
  return (
    <DeskSettingsProvider value={useDeskSettings()}>
      <Chart key={chart} id={chart} />
    </DeskSettingsProvider>
  );
}
function Pair({ menuOn }: { menuOn: string }) {
  return (
    <DeskSettingsProvider value={useDeskSettings()}>
      {['first-1', 'second-1'].map((id) => (
        <div key={id} data-side={id}>
          <Chart id={id} shown={menuOn === id} />
        </div>
      ))}
    </DeskSettingsProvider>
  );
}

let box: HTMLDivElement;
let root: Root;
const open = (chart: string) =>
  act(async () =>
    root.render(
      <TestSessionProvider value={session}>
        <Desk chart={chart} />
      </TestSessionProvider>,
    ),
  );
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((one) => one.textContent?.trim() === name || one.getAttribute('aria-label') === name)!;
const press = (el: Element) => act(async () => (el as HTMLElement).click());
const type = (label: string, text: string) =>
  act(async () => {
    const field = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const names = () => [...document.querySelectorAll('.lo-fly-row--plain .lo-fly-label')].map((el) => el.textContent);

const RSI = addStudy(EMPTY_STORE, 'rsi');
const drawing = {
  id: 'TEST-line',
  kind: 'horizontal',
  points: [{ time: 1_700_006_400, price: '57000' }],
  tone: 'accent',
  locked: false,
  hidden: false,
};
const drawn = { version: 1, drawings: [drawing], groups: [], hiddenAll: false };

beforeEach(() => {
  for (const name of Object.keys(kept)) delete kept[name];
  localStorage.clear();
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

describe('a named set of indicators', () => {
  // Catches: putting a set on a chart wiping the drawings or candle type kept in the same account record; the record without them is still valid to its schema.
  it('is saved from one chart and put on another, whose drawings and candle type stay as they were', async () => {
    const value: DeskSettingsValue = deskSettingsValueSchema.parse({
      chart: { mode: 'bars', panels: { 'first-1': { studies: RSI }, 'second-1': { drawings: { 'BTC-PERP': drawn } } } },
    });
    kept['trade.desk.settings'] = { version: 1, value };
    await open('first-1');
    await press(button('Save these as a set'));
    await type('Name this set', 'TEST scalp');
    await press(button('Save'));
    expect(sets().map((one) => [one.name, one.studies.map((study) => study.kind), one.drawings])).toEqual([
      ['TEST scalp', ['rsi'], undefined],
    ]);

    await open('second-1');
    expect(names()).toEqual([]);
    await press(document.querySelector('[data-set="TEST scalp"] .is-apply')!);
    expect(names()).toEqual(['Relative Strength Index 14']);
    expect(settings().chart?.mode).toBe('bars');
    expect(settings().chart?.panels?.['second-1']?.drawings).toEqual({ 'BTC-PERP': drawn });

    await press(button('Undo'));
    expect(names()).toEqual([]);
    expect(settings().chart?.panels?.['first-1']?.studies?.studies.map((study) => study.kind)).toEqual(['rsi']);
  });

  // Catches: a set just saved missing from a chart already open beside it until a reload, because each chart holds its own copy of the record; the other cases mount one chart at a time.
  it('saved on one chart, is in the menu of a chart already open beside it, with no reload', async () => {
    kept['trade.desk.settings'] = { version: 1, value: { chart: { panels: { 'first-1': { studies: RSI } } } } };
    const sideBySide = (menuOn: string) =>
      act(async () =>
        root.render(
          <TestSessionProvider value={session}>
            <Pair menuOn={menuOn} />
          </TestSessionProvider>,
        ),
      );
    const inMenu = () => document.querySelectorAll('[data-side="second-1"] [data-set="TEST scalp"]').length;
    await sideBySide('first-1');
    await press(button('Save these as a set'));
    await type('Name this set', 'TEST scalp');
    await press(button('Save'));
    expect(sets()).toHaveLength(1);
    expect(inMenu()).toBe(0);
    await sideBySide('second-1');
    expect(inMenu()).toBe(1);
  });

  // Catches: a set overwritten without a question when its name is typed in other capitals, which loses the trader's settings; the overwritten record is valid.
  it('asks before it saves over a set of the same name', async () => {
    kept['trade.desk.settings'] = { version: 1, value: { chart: { panels: { 'first-1': { studies: RSI } } } } };
    kept['charts.templates'] = { version: 1, value: withSet({ templates: [] }, 'TEST scalp', EMPTY_STORE, new Date(0)) };
    await open('first-1');
    await press(button('Save these as a set'));
    await type('Name this set', 'test SCALP');
    await press(button('Save'));
    expect(sets()[0]!.studies).toEqual([]);
    await press(button('Replace'));
    expect(sets().map((one) => one.studies.map((study) => study.kind))).toEqual([['rsi']]);
  });
});

describe('what a set keeps', () => {
  // Catches: saving again over an older template deleting the drawings it held; those fields are optional, so types and schema allow their loss.
  it('leaves the drawings and the look an older template already held in it when it is saved again', () => {
    const was: ChartTemplatesValue = withSet({ templates: [] }, 'TEST room', EMPTY_STORE, new Date(0));
    const older = { ...was.templates[0]!, style: 'area', drawings: { symbol: 'BTC-PERP', items: [drawing] } };
    const next = withSet({ templates: [older] } as ChartTemplatesValue, 'TEST room', RSI, new Date(1));
    expect(next.templates).toHaveLength(1);
    expect(next.templates[0]).toMatchObject({ id: older.id, style: 'area', drawings: older.drawings, studies: [{ kind: 'rsi' }] });
  });
});

describe('what new charts start with', () => {
  // Catches: choosing what new charts start with changing the indicators of a chart already set up; both charts read one record, and any answer fits its type.
  it('is the chosen set for a chart with none of its own, and this chart keeps what it shows', () => {
    const sma = addStudy(EMPTY_STORE, 'sma');
    const value: DeskSettingsValue = { chart: { studies: RSI } } as DeskSettingsValue;
    const next = withStart(value, sma, EMPTY_STORE, { id: 'first-1' });
    const kinds = (chart: string) => studiesOf(next, EMPTY_STORE, chart).studies.map((study) => study.kind);
    expect(kinds('first-1')).toEqual(['rsi']);
    expect(kinds('new-1')).toEqual(['sma']);
  });
});
