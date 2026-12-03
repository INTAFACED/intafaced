/**
 * The settings dialog's Chart pages (Display, Price, Data, Trading), ported from the redesign's chart settings pages:
 * the chart's nine switches and its drawing settings (crosshair snap and target, zoom anchor, gridline directions, the
 * candle's parts, high and low markers, the markers of the main market, compared markets and indicators, open-order
 * lines by kind, the open position's result unit and stacked labels). Held with the account (`trade.desk.settings`),
 * the nine carried over from this device's on the first read; the desk's charts and the full chart draw them. A switch
 * the desk's chart does not draw is shown off with the reason, never hidden and never pretending.
 */
import { useState, type ReactNode } from 'react';
import { Button, Checkbox, Radio, Switch } from '@intafaced/ui/lit';
import { ORDER_KINDS, type ChartLook, type OrderKind } from '../../charts/chart-look';
import { useDeskChartSwitches, type ChartSwitch } from './desk-chart-switches';
import { perpsSettingsCopy } from './settings-copy';
import './desk-chart-settings.css';

export type ChartPage = 'chart-display' | 'chart-price' | 'chart-data' | 'chart-trading';

type Copy = ReturnType<typeof perpsSettingsCopy.useCopy>['t'];
/** Every word without a value to fill in. */
type Key = Exclude<Parameters<Copy>[0], 'Not saved'>;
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
  'chart-trading': { switches: [], look: ['openOrders', 'orderKinds', 'openPositions', 'pnlUnit', 'stackLabels'] },
};

const MODE_LABELS = { candles: 'Type candles', bars: 'Type bars', line: 'Type line', area: 'Type area' } as const;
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
      <div role="alert" className="lt-stack-tight">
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
    <div className="pds-page pcs-page" data-testid={`perps-settings-${page}`}>
      {page === 'chart-display' ? <DisplayPage {...parts} /> : null}
      {page === 'chart-price' ? <PricePage {...parts} /> : null}
      {page === 'chart-data' ? <DataPage {...parts} /> : null}
      {page === 'chart-trading' ? <TradingPage {...parts} /> : null}
      <p className="lt-note">{t('Chart kept')}</p>
      {problem ? (
        <p role="alert" className="lt-note" data-testid="perps-settings-chart-problem">
          {problem}
        </p>
      ) : null}
      {keys.switches.length + keys.look.length > 0 ? (
        <div className="pds-reset">
          <Button
            size="sm"
            data-testid={`perps-settings-${page}-reset`}
            onClick={() => void write(() => chart.resetPage(keys.switches, keys.look))}
          >
            {t('Reset')}
          </Button>
        </div>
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
function SwitchRow({ t, chart, sw, id, label, note, drawn = true }: Parts & { id: ChartSwitch; label: Key; note: Key; drawn?: boolean }) {
  return (
    <div className="pds-row" data-drawn={drawn ? 'yes' : 'no'}>
      <div className="pds-row-words">
        <span className="pds-row-label">{t(label)}</span>
        <span className="lt-note">{t(note)}</span>
      </div>
      <Switch
        label={t(label)}
        checked={drawn ? chart.switches[id] : false}
        disabled={!drawn}
        onChange={(next) => sw(id, next)}
        data-testid={`perps-settings-chart-${id}`}
      />
    </div>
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
}: Parts & { id: LookSwitch; label: Key; note?: Key; off?: boolean }) {
  return (
    <div className="pds-row">
      <div className="pds-row-words">
        <span className="pds-row-label">{t(label)}</span>
        {note ? <span className="lt-note">{t(note)}</span> : null}
      </div>
      <Switch
        label={t(label)}
        checked={chart.look[id]}
        disabled={off}
        onChange={(next) => look(lookPatch(id, next))}
        data-testid={`perps-settings-chart-${id}`}
      />
    </div>
  );
}

/** Tick boxes under a switch, disabled while it is off. */
function Checks({ t, chart, look, ids, off }: Parts & { ids: readonly { id: LookSwitch; label: Key }[]; off: boolean }) {
  return (
    <div className="pcs-checks" aria-disabled={off}>
      {ids.map(({ id, label }) => (
        <Checkbox
          key={id}
          checked={chart.look[id]}
          disabled={off}
          onCheckedChange={(next) => look(lookPatch(id, next))}
          data-testid={`perps-settings-chart-${id}`}
        >
          {t(label)}
        </Checkbox>
      ))}
    </div>
  );
}

/** One choice of a few, as radio buttons in a fieldset. */
function Choice<V extends string>({
  t,
  name,
  legend,
  value,
  labels,
  onPick,
  disabled = false,
  note,
}: {
  t: Copy;
  name: string;
  legend: Key;
  value: V;
  labels: Record<V, Key>;
  onPick: (value: V) => void;
  disabled?: boolean;
  note?: ReactNode;
}) {
  return (
    <fieldset className="pds-group pcs-choice" disabled={disabled} data-testid={`perps-settings-chart-${name}`}>
      <legend className="pds-title">{t(legend)}</legend>
      {(Object.keys(labels) as V[]).map((option) => {
        const word: Key = labels[option];
        return (
          <Radio
            key={option}
            name={`perps-chart-${name}`}
            value={option}
            checked={value === option}
            onSelect={() => onPick(option)}
            data-testid={`perps-settings-chart-${name}-${option}`}
          >
            {t(word)}
          </Radio>
        );
      })}
      {note}
    </fieldset>
  );
}

function DisplayPage(parts: Parts) {
  const { t, chart, look } = parts;
  const colour = { t, legend: 'Chart colour' } as const;
  return (
    <>
      <div className="pcs-section">
        <Choice t={t} name="mode" legend="Chart type" value={chart.look.mode} labels={MODE_LABELS} onPick={(mode) => look({ mode })} />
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
      <div className="pcs-section">
        <Choice t={t} name="zoom" legend="Zoom" value={chart.look.zoom} labels={ZOOM_LABELS} onPick={(zoom) => look({ zoom })} />
      </div>
      <div className="pcs-section">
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
      <div className="pcs-section">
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
      <fieldset className="pds-group pcs-section">
        <legend className="pds-title">{t('Candles')}</legend>
        <Checks
          {...parts}
          off={false}
          ids={[
            { id: 'candleBody', label: 'Candle body' },
            { id: 'candleBorder', label: 'Candle border' },
            { id: 'candleWick', label: 'Candle wicks' },
          ]}
        />
        <p className="lt-note">{t('Candles note')}</p>
      </fieldset>
      <div className="pcs-section">
        <SwitchRow {...parts} id="alertLevels" label="Show alerts" note="Show alerts note" />
      </div>
    </>
  );
}

function PricePage(parts: Parts) {
  const { t, chart, look } = parts;
  const { mainMarkers, compareMarkers, studyMarkers } = chart.look;
  return (
    <>
      <div className="pcs-section">
        <Choice
          t={t}
          name="highLow"
          legend="High and low"
          value={chart.look.highLow ? 'on' : 'off'}
          labels={{ on: 'On', off: 'Off' }}
          onPick={(v) => look({ highLow: v === 'on' })}
          note={<p className="lt-note">{t('High and low note')}</p>}
        />
      </div>
      <div className="pcs-section">
        <h3 className="pds-title">{t('Markers')}</h3>
        <LookSwitchRow {...parts} id="mainMarkers" label="Main market" />
        <Checks
          {...parts}
          off={!mainMarkers}
          ids={[
            { id: 'mainPriceLine', label: 'Price line' },
            { id: 'mainPriceLabel', label: 'Price label' },
            { id: 'mainName', label: 'Name on label' },
          ]}
        />
        <LookSwitchRow {...parts} id="countdown" label="Countdown" note="Countdown note" off={!mainMarkers || !chart.look.mainPriceLabel} />
        <LookSwitchRow {...parts} id="compareMarkers" label="Compared markets" />
        <Checks
          {...parts}
          off={!compareMarkers}
          ids={[
            { id: 'comparePriceLine', label: 'Price line' },
            { id: 'comparePriceLabel', label: 'Price label' },
            { id: 'compareName', label: 'Name on label' },
          ]}
        />
        <LookSwitchRow {...parts} id="studyMarkers" label="Indicators" />
        <Checks
          {...parts}
          off={!studyMarkers}
          ids={[
            { id: 'studyLastLine', label: 'Last value line' },
            { id: 'studyLastLabel', label: 'Last value label' },
          ]}
        />
        <SwitchRow {...parts} id="showName" label="Symbol name" note="Symbol name note" drawn={false} />
      </div>
      <div className="pcs-section">
        <h3 className="pds-title">{t('Scales')}</h3>
        <SwitchRow {...parts} id="priceScale" label="Price scale" note="Price scale note" />
        <SwitchRow {...parts} id="logScale" label="Log scale" note="Log scale note" />
      </div>
    </>
  );
}

function DataPage(parts: Parts) {
  const { t } = parts;
  return (
    <>
      <div className="pcs-section">
        <h3 className="pds-title">{t('Status line')}</h3>
        <SwitchRow {...parts} id="showTime" label="Status time" note="Status time note" />
        <SwitchRow {...parts} id="showChange" label="Status change" note="Status change note" />
      </div>
      <div className="pcs-section">
        <h3 className="pds-title">{t('Scales')}</h3>
        <SwitchRow {...parts} id="timeScale" label="Time scale" note="Time scale note" />
      </div>
      <p className="lt-note">{t('Data note')}</p>
    </>
  );
}

function TradingPage(parts: Parts) {
  const { t, chart, look } = parts;
  const { openOrders, openPositions, orderKinds } = chart.look;
  return (
    <>
      <div className="pcs-section">
        <LookSwitchRow {...parts} id="openOrders" label="Show open orders" note="Show open orders note" />
        <div className="pcs-checks" aria-disabled={!openOrders}>
          {ORDER_KINDS.map((kind) => (
            <Checkbox
              key={kind}
              checked={orderKinds[kind]}
              disabled={!openOrders}
              onCheckedChange={(next) => look({ orderKinds: { [kind]: next } })}
              data-testid={`perps-settings-chart-orderKinds-${kind}`}
            >
              {t(KIND_LABELS[kind])}
            </Checkbox>
          ))}
        </div>
        <p className="lt-note">{t('Order kinds note')}</p>
      </div>
      <div className="pcs-section">
        <LookSwitchRow {...parts} id="openPositions" label="Show open positions" note="Show open positions note" />
        <Choice
          t={t}
          name="pnlUnit"
          legend="Open P&L"
          value={chart.look.pnlUnit}
          labels={PNL_LABELS}
          onPick={(pnlUnit) => look({ pnlUnit })}
          disabled={!openPositions}
          note={<p className="lt-note">{t('Pnl percent note')}</p>}
        />
        <LookSwitchRow {...parts} id="stackLabels" label="Stack labels" note="Stack labels note" />
      </div>
      <div className="pcs-section">
        <SwitchRow {...parts} id="orderButton" label="Order button" note="Order button note" drawn={false} />
      </div>
      <p className="lt-note">{t('Trading note')}</p>
    </>
  );
}
