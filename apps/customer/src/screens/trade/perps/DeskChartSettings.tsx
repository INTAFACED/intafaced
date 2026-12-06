/**
 * The settings dialog's Chart pages (Display, Price, Data, Trading), ported from the redesign's chart settings pages:
 * the chart's nine switches and its drawing settings (crosshair snap and target, zoom anchor, gridline directions, the
 * candle's parts, high and low markers, the markers of the main market, compared markets and indicators, open-order
 * lines by kind, the open position's result unit and stacked labels). Held with the account (`trade.desk.settings`),
 * the nine carried over from this device's on the first read; the desk's charts and the full chart draw them. A switch
 * the desk's chart does not draw is shown off with the reason, never hidden and never pretending. Drawn as the redesign's
 * pages: no notes under the sections, and a group of choices under its switch has no heading of its own (its name is
 * still its fieldset's, for a screen reader). The chart's type, which the redesign sets from the chart itself, stays
 * here, last on Display, until the desk's chart has a key of its own for it.
 */
import { useId, useState } from 'react';
import { Button, InfoTip } from '@intafaced/ui/lit';
import {
  CANDLE_COLOUR_TOKEN,
  CANDLE_COLOURS,
  ORDER_KINDS,
  type CandleColour,
  type CandlePart,
  type ChartLook,
  type OrderKind,
} from '../../charts/chart-look';
import { usePreferences } from '../../../shared/preferences';
import { useDeskChartSwitches, type ChartSwitch } from './desk-chart-switches';
import { perpsSettingsCopy, type PlainSettingsKey } from './settings-copy';
import { CheckRow, RadioRow, ResetKey, SwitchRow as Row } from './overlay-parts';

export type ChartPage = 'chart-display' | 'chart-price' | 'chart-data' | 'chart-trading';

type Copy = ReturnType<typeof perpsSettingsCopy.useCopy>['t'];
/** Every word without a value to fill in. */
type Key = PlainSettingsKey;
type Write = () => Promise<{ ok: true } | { ok: false; code: string }>;
type Chart = ReturnType<typeof useDeskChartSwitches>;
type LookPatch = Parameters<Chart['setLook']>[0];

/** What each page's Reset puts back: its switches and its drawing settings. */
const PAGE_KEYS: Record<ChartPage, { switches: readonly ChartSwitch[]; look: readonly (keyof ChartLook)[] }> = {
  'chart-display': {
    switches: ['gridLines', 'alertLevels'],
    look: [
      'mode',
      'lineColour',
      'areaColour',
      'barColour',
      'zoom',
      'snap',
      'snapTo',
      'gridMode',
      'candleBody',
      'candleBorder',
      'candleWick',
      'candleColours',
    ],
  },
  'chart-price': {
    switches: ['priceScale', 'logScale'],
    look: [
      'highLow',
      'mainMarkers',
      'mainPriceLine',
      'mainPriceLabel',
      'mainName',
      'countdown',
      'compareMarkers',
      'comparePriceLine',
      'comparePriceLabel',
      'compareName',
      'studyMarkers',
      'studyLastLine',
      'studyLastLabel',
    ],
  },
  'chart-data': { switches: ['showTime', 'showChange', 'timeScale'], look: [] },
  'chart-trading': { switches: [], look: ['openOrders', 'orderKinds', 'openPositions', 'pnlUnit', 'stackLabels', 'optionOrders'] },
};

const MODE_LABELS = {
  candles: 'Type candles',
  bars: 'Type bars',
  line: 'Type line',
  area: 'Type area',
  columns: 'Type columns',
  'heikin-ashi': 'Type heikin ashi',
} as const;
const COLOUR_LABELS = {
  lime: 'Colour lime',
  white: 'Colour white',
  amber: 'Colour amber',
  pink: 'Colour pink',
  cyan: 'Colour cyan',
} as const;
const BAR_COLOUR_LABELS = { updown: 'Colour updown', ...COLOUR_LABELS } as const;
const SNAP_LABELS = { open: 'Snap open', close: 'Snap close', ohlc: 'Snap ohlc', high: 'Snap high', low: 'Snap low' } as const;
const GRID_LABELS = { both: 'Grid both', vertical: 'Grid vertical', horizontal: 'Grid horizontal' } as const;
const ZOOM_LABELS = { right: 'Zoom right', cursor: 'Zoom cursor' } as const;
const PNL_LABELS = { amount: 'Pnl amount', percent: 'Pnl percent' } as const;
const KIND_LABELS: Record<OrderKind, Key> = {
  market: 'Kind market',
  limit: 'Kind limit',
  stopMarket: 'Kind stop market',
  stopLimit: 'Kind stop limit',
  trailingStop: 'Kind trailing stop',
};

export function ChartSettingsPage({ page }: { page: ChartPage }) {
  const { t } = perpsSettingsCopy.useCopy();
  const chart = useDeskChartSwitches();
  const { record } = chart;
  const [problem, setProblem] = useState<string | null>(null);
  const write = async (run: Write) => {
    setProblem(null);
    const done = await run();
    if (!done.ok) setProblem(t('Not saved', { code: done.code }));
  };
  if (record.status === 'signed-out') return <p data-testid="perps-settings-chart-signed-out">{t('Chart signed out')}</p>;
  if (record.status === 'loading') return <p role="status">{t('Loading')}</p>;
  if (record.status === 'failed')
    return (
      <div role="alert">
        <p>{t('Read failed')}</p>
        <Button size="sm" onClick={record.reload}>
          {t('Retry')}
        </Button>
      </div>
    );
  const parts: Parts = {
    t,
    chart,
    sw: (key, on) => void write(() => chart.set(key, on)),
    look: (patch) => void write(() => chart.setLook(patch)),
  };
  const keys = PAGE_KEYS[page];
  return (
    <div data-testid={`perps-settings-${page}`} className={page === 'chart-display' ? undefined : 'lo-chart-rows'}>
      {page === 'chart-display' ? <DisplayPage {...parts} /> : null}
      {page === 'chart-price' ? <PricePage {...parts} /> : null}
      {page === 'chart-data' ? <DataPage {...parts} /> : null}
      {page === 'chart-trading' ? <TradingPage {...parts} /> : null}
      {problem ? (
        <p role="alert" className="lo-disclosure" data-testid="perps-settings-chart-problem">
          {problem}
        </p>
      ) : null}
      {keys.switches.length + keys.look.length > 0 ? (
        <ResetKey testId={`perps-settings-${page}-reset`} onClick={() => void write(() => chart.resetPage(keys.switches, keys.look))}>
          {t('Reset')}
        </ResetKey>
      ) : null}
    </div>
  );
}

interface Parts {
  t: Copy;
  chart: Chart;
  sw: (key: ChartSwitch, on: boolean) => void;
  look: (patch: LookPatch) => void;
}

/** One of the nine switches, with its words; one the desk's chart doesn't draw is shown off and disabled. */
function SwitchRow({
  t,
  chart,
  sw,
  id,
  label,
  note,
  drawn = true,
  plain = false,
}: Parts & { id: ChartSwitch; label: Key; note: Key; drawn?: boolean; plain?: boolean }) {
  return (
    <Row
      plain={plain}
      label={t(label)}
      help={t(note)}
      why={drawn ? undefined : t(note)}
      checked={drawn ? chart.switches[id] : false}
      disabled={!drawn}
      onChange={(next) => sw(id, next)}
      testId={`perps-settings-chart-${id}`}
    />
  );
}

type LookSwitch = { [K in keyof ChartLook]: ChartLook[K] extends boolean ? K : never }[keyof ChartLook];

/** One on-or-off drawing setting, as a change. */
function lookPatch(id: LookSwitch, on: boolean): LookPatch {
  const patch: LookPatch = {};
  patch[id] = on;
  return patch;
}

/** A drawing setting that is on or off, as a switch heading its group. */
function LookSwitchRow({
  t,
  chart,
  look,
  id,
  label,
  note,
  off = false,
  plain = false,
}: Parts & { id: LookSwitch; label: Key; note?: Key; off?: boolean; plain?: boolean }) {
  return (
    <Row
      label={t(label)}
      help={note ? t(note) : undefined}
      checked={chart.look[id]}
      disabled={off}
      plain={plain}
      onChange={(next) => look(lookPatch(id, next))}
      testId={`perps-settings-chart-${id}`}
    />
  );
}

/** Tick boxes under a switch, disabled while it is off. */
function Checks({ t, chart, look, ids, off }: Parts & { ids: readonly { id: LookSwitch; label: Key }[]; off: boolean }) {
  return (
    <div className={off ? 'lo-subchecks is-disabled' : 'lo-subchecks'} aria-disabled={off}>
      {ids.map(({ id, label }) => (
        <CheckRow
          key={id}
          checked={chart.look[id]}
          disabled={off}
          onChange={(next) => look(lookPatch(id, next))}
          testId={`perps-settings-chart-${id}`}
        >
          {t(label)}
        </CheckRow>
      ))}
    </div>
  );
}

const CANDLE_COLOUR_LABELS: Record<CandleColour, Key> = {
  up: 'Colour up',
  down: 'Colour down',
  lime: 'Colour lime',
  white: 'Colour white',
  amber: 'Colour amber',
  pink: 'Colour pink',
  cyan: 'Colour cyan',
};
const CANDLE_ROWS: readonly { part: CandlePart; label: Key; shown?: 'candleBody' | 'candleBorder' | 'candleWick' }[] = [
  { part: 'body', label: 'Candle body', shown: 'candleBody' },
  { part: 'border', label: 'Candle border', shown: 'candleBorder' },
  { part: 'wick', label: 'Candle wicks', shown: 'candleWick' },
  { part: 'other', label: 'Other chart types' },
];

/**
 * The redesign's Chart colours (S07a): body, border and wicks, each drawn or not and with an up and a down colour, and
 * one up and down pair for every other chart type. A square opens a grid of the app's own palette; a colour that would
 * make up and down the same is refused there. With Accessible colours on, the chart keeps its accessible pair and the
 * rows say so.
 */
function CandleColours({ t, chart, look }: Parts) {
  const { accessibleColours } = usePreferences();
  const [open, setOpen] = useState<{ part: CandlePart; side: 'up' | 'down' } | null>(null);
  const why = useId();
  const pick = (part: CandlePart, side: 'up' | 'down', colour: CandleColour) => {
    const pair = chart.look.candleColours[part];
    setOpen(null);
    if (pair[side === 'up' ? 'down' : 'up'] === colour) return;
    look({ candleColours: { ...chart.look.candleColours, [part]: { ...pair, [side]: colour } } });
  };
  return (
    <fieldset className="lo-field lo-settings-part" data-testid="perps-settings-chart-colours">
      <legend className="lo-section-title">{t('Chart colours')}</legend>
      {CANDLE_ROWS.map(({ part, label, shown }) => {
        const pair = chart.look.candleColours[part];
        return (
          <div key={part} className="lo-color-row">
            {shown ? (
              <CheckRow
                checked={chart.look[shown]}
                onChange={(next) => look(lookPatch(shown, next))}
                testId={`perps-settings-chart-${shown}`}
              >
                {t(label)}
              </CheckRow>
            ) : (
              <span className="lo-color-label">{t(label)}</span>
            )}
            <span className="lo-swatches">
              {(['up', 'down'] as const).map((side) => {
                const isOpen = open?.part === part && open.side === side;
                const other = pair[side === 'up' ? 'down' : 'up'];
                return (
                  <span key={side} className="lo-swatch-slot">
                    <Button
                      tone="bare"
                      className="lo-swatch"
                      aria-label={t(side === 'up' ? 'Colour of up' : 'Colour of down', {
                        part: t(label),
                        colour: t(CANDLE_COLOUR_LABELS[pair[side]]),
                      })}
                      aria-expanded={isOpen}
                      disabled={accessibleColours}
                      aria-describedby={accessibleColours ? why : undefined}
                      data-colour={pair[side]}
                      data-testid={`perps-settings-colour-${part}-${side}`}
                      onClick={() => setOpen(isOpen ? null : { part, side })}
                    >
                      <span className="lo-swatch-chip" style={{ background: `var(${CANDLE_COLOUR_TOKEN[pair[side]]})` }} />
                    </Button>
                    {isOpen ? (
                      <span
                        className="lo-color-popover"
                        role="group"
                        aria-label={t('Colour grid', { part: t(label) })}
                        data-testid="perps-settings-colour-grid"
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation();
                            setOpen(null);
                          }
                        }}
                      >
                        {CANDLE_COLOURS.map((colour) => (
                          <Button
                            key={colour}
                            tone="bare"
                            className="lo-color-token"
                            aria-label={
                              colour === other
                                ? t('Colour taken', { colour: t(CANDLE_COLOUR_LABELS[colour]) })
                                : t(CANDLE_COLOUR_LABELS[colour])
                            }
                            title={
                              colour === other
                                ? t('Colour taken', { colour: t(CANDLE_COLOUR_LABELS[colour]) })
                                : t(CANDLE_COLOUR_LABELS[colour])
                            }
                            aria-pressed={colour === pair[side]}
                            disabled={colour === other}
                            data-testid={`perps-settings-colour-${colour}`}
                            onClick={() => pick(part, side, colour)}
                          >
                            <span className="lo-swatch-chip" style={{ background: `var(${CANDLE_COLOUR_TOKEN[colour]})` }} />
                          </Button>
                        ))}
                      </span>
                    ) : null}
                  </span>
                );
              })}
            </span>
          </div>
        );
      })}
      {accessibleColours ? (
        <p id={why} className="lo-order-sublabel">
          {t('Colours accessible note')}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * One choice of a few, as radio buttons in a fieldset. `heading`: its name heads it, as a section's does; otherwise it
 * sits under the switch that turns it on, and its name is only for a screen reader.
 */
function Choice<V extends string>({
  t,
  name,
  legend,
  value,
  labels,
  onPick,
  disabled = false,
  heading = false,
  tips = {},
}: {
  t: Copy;
  name: string;
  legend: Key;
  value: V;
  labels: Record<V, Key>;
  onPick: (value: V) => void;
  disabled?: boolean;
  heading?: boolean;
  /** An option's (i) beside its words, outside the radio's label so a press on it never picks the option. */
  tips?: Partial<Record<V, { text: Key; label: Key }>>;
}) {
  return (
    <fieldset className="lo-field" disabled={disabled} data-testid={`perps-settings-chart-${name}`}>
      <legend className={heading ? 'lo-section-title' : 'lit-sr'}>{t(legend)}</legend>
      <div className={disabled ? 'lo-radios is-disabled' : 'lo-radios'}>
        {(Object.keys(labels) as V[]).map((option) => {
          const word: Key = labels[option];
          const tip = tips[option];
          const row = (
            <RadioRow
              key={option}
              name={`perps-chart-${name}`}
              value={option}
              checked={value === option}
              onPick={() => onPick(option)}
              testId={`perps-settings-chart-${name}-${option}`}
            >
              {t(word)}
            </RadioRow>
          );
          return tip ? (
            <div key={option} className="lo-radio-tip">
              {row}
              <InfoTip text={t(tip.text)} label={t(tip.label)} side="end" data-testid={`perps-settings-chart-${name}-${option}-tip`} />
            </div>
          ) : (
            row
          );
        })}
      </div>
    </fieldset>
  );
}

function DisplayPage(parts: Parts) {
  const { t, chart, look } = parts;
  const colour = { t, legend: 'Chart colour' } as const;
  return (
    <>
      <div className="lo-settings-part">
        <Choice t={t} name="zoom" legend="Zoom" heading value={chart.look.zoom} labels={ZOOM_LABELS} onPick={(zoom) => look({ zoom })} />
      </div>
      <div className="lo-settings-part">
        <LookSwitchRow {...parts} id="snap" label="Snap" note="Snap note" />
        <Choice
          t={t}
          name="snapTo"
          legend="Snap target"
          value={chart.look.snapTo}
          labels={SNAP_LABELS}
          onPick={(snapTo) => look({ snapTo })}
          disabled={!chart.look.snap}
        />
      </div>
      <div className="lo-settings-part">
        <SwitchRow {...parts} id="gridLines" label="Gridlines" note="Gridlines note" />
        <Choice
          t={t}
          name="gridMode"
          legend="Gridline mode"
          value={chart.look.gridMode}
          labels={GRID_LABELS}
          onPick={(gridMode) => look({ gridMode })}
          disabled={!chart.switches.gridLines}
        />
      </div>
      <CandleColours {...parts} />
      <div className="lo-settings-part">
        <SwitchRow {...parts} id="alertLevels" label="Show alerts" note="Show alerts note" />
      </div>
      <div className="lo-settings-part">
        <Choice
          t={t}
          name="mode"
          legend="Chart type"
          heading
          value={chart.look.mode}
          labels={MODE_LABELS}
          onPick={(mode) => look({ mode })}
        />
        {chart.look.mode === 'line' ? (
          <Choice
            {...colour}
            name="lineColour"
            value={chart.look.lineColour}
            labels={COLOUR_LABELS}
            onPick={(lineColour) => look({ lineColour })}
          />
        ) : chart.look.mode === 'area' ? (
          <Choice
            {...colour}
            name="areaColour"
            value={chart.look.areaColour}
            labels={COLOUR_LABELS}
            onPick={(areaColour) => look({ areaColour })}
          />
        ) : chart.look.mode === 'bars' ? (
          <Choice
            {...colour}
            name="barColour"
            value={chart.look.barColour}
            labels={BAR_COLOUR_LABELS}
            onPick={(barColour) => look({ barColour })}
          />
        ) : null}
      </div>
    </>
  );
}

function PricePage(parts: Parts) {
  const { t, chart, look } = parts;
  const { mainMarkers, compareMarkers, studyMarkers } = chart.look;
  return (
    <>
      <div className="lo-settings-part">
        <Choice
          t={t}
          name="highLow"
          legend="High and low"
          heading
          value={chart.look.highLow ? 'on' : 'off'}
          labels={{ on: 'On', off: 'Off' }}
          onPick={(v) => look({ highLow: v === 'on' })}
        />
      </div>
      <div className="lo-settings-part">
        <h3 className="lo-section-title">{t('Markers')}</h3>
        <LookSwitchRow {...parts} id="mainMarkers" label="Main market" plain />
        <Checks
          {...parts}
          off={!mainMarkers}
          ids={[
            { id: 'mainPriceLine', label: 'Price line' },
            { id: 'mainPriceLabel', label: 'Price label' },
            { id: 'mainName', label: 'Name on label' },
          ]}
        />
        {/* The redesign's fourth tick under the main market; its own setting, so the main market's switch never locks it. */}
        <Checks {...parts} off={false} ids={[{ id: 'countdown', label: 'Countdown' }]} />
        <LookSwitchRow {...parts} id="compareMarkers" label="Compared markets" plain />
        <Checks
          {...parts}
          off={!compareMarkers}
          ids={[
            { id: 'comparePriceLine', label: 'Price line' },
            { id: 'comparePriceLabel', label: 'Price label' },
            { id: 'compareName', label: 'Name on label' },
          ]}
        />
        <LookSwitchRow {...parts} id="studyMarkers" label="Indicators" plain />
        <Checks
          {...parts}
          off={!studyMarkers}
          ids={[
            { id: 'studyLastLine', label: 'Last value line' },
            { id: 'studyLastLabel', label: 'Last value label' },
          ]}
        />
        <SwitchRow {...parts} id="showName" label="Symbol name" note="Symbol name note" drawn={false} plain />
      </div>
      <div className="lo-settings-part">
        <h3 className="lo-section-title">{t('Scales')}</h3>
        <SwitchRow {...parts} id="priceScale" label="Price scale" note="Price scale note" plain />
        <SwitchRow {...parts} id="logScale" label="Log scale" note="Log scale note" plain />
      </div>
    </>
  );
}

function DataPage(parts: Parts) {
  const { t } = parts;
  return (
    <>
      <div className="lo-settings-part">
        <h3 className="lo-section-title">{t('Status line')}</h3>
        <SwitchRow {...parts} id="showTime" label="Status time" note="Status time note" plain />
        <SwitchRow {...parts} id="showChange" label="Status change" note="Status change note" plain />
      </div>
      <div className="lo-settings-part">
        <h3 className="lo-section-title">{t('Scales')}</h3>
        <SwitchRow {...parts} id="timeScale" label="Time scale" note="Time scale note" plain />
      </div>
    </>
  );
}

function TradingPage(parts: Parts) {
  const { t, chart, look } = parts;
  const { openOrders, orderKinds } = chart.look;
  return (
    <>
      <div className="lo-settings-part">
        <LookSwitchRow {...parts} id="openOrders" label="Show open orders" note="Show open orders note" />
        <div className={openOrders ? 'lo-subchecks' : 'lo-subchecks is-disabled'} aria-disabled={!openOrders}>
          {ORDER_KINDS.map((kind) => (
            <CheckRow
              key={kind}
              checked={orderKinds[kind]}
              disabled={!openOrders}
              onChange={(next) => look({ orderKinds: { [kind]: next } })}
              testId={`perps-settings-chart-orderKinds-${kind}`}
            >
              {t(KIND_LABELS[kind])}
            </CheckRow>
          ))}
        </div>
      </div>
      <div className="lo-settings-part">
        <LookSwitchRow {...parts} id="openPositions" label="Show open positions" note="Show open positions note" />
        <Choice
          t={t}
          name="pnlUnit"
          legend="Open P&L"
          value={chart.look.pnlUnit}
          labels={PNL_LABELS}
          tips={{ percent: { text: 'Pnl percent tip', label: 'Pnl percent tip label' } }}
          onPick={(pnlUnit) => look({ pnlUnit })}
        />
        {/* The redesign's tick (S07d, C96). No option position can be read, so it stays off and its (i) says why. */}
        <div className="lo-radio-tip">
          <CheckRow checked={false} disabled onChange={() => undefined} testId="perps-settings-chart-optionPositions">
            {t('Option positions')}
          </CheckRow>
          <InfoTip
            text={t('Option positions note')}
            label={t('Option positions note label')}
            side="end"
            data-testid="perps-settings-chart-optionPositions-tip"
          />
        </div>
        <LookSwitchRow {...parts} id="stackLabels" label="Stack labels" note="Stack labels note" />
      </div>
      <div className="lo-settings-part">
        <LookSwitchRow {...parts} id="optionOrders" label="Option orders" note="Option orders note" />
      </div>
      <div className="lo-settings-part">
        <SwitchRow {...parts} id="orderButton" label="Order button" note="Order button note" drawn={false} />
      </div>
    </>
  );
}
