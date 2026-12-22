import { useId, useState, type KeyboardEvent } from 'react';
import { Button, ButtonLink, InfoTip } from '@intafaced/ui/lit';
import { OnlyOn } from '@intafaced/ui/product';
import {
  CANDLE_COLOUR_TOKEN,
  CANDLE_COLOURS,
  ORDER_KINDS,
  type CandleColour,
  type CandlePart,
  type ChartLook,
  type OrderKind,
} from '../../../charts';
import { usePreferences } from '../../../../shared/preferences';
import { useDeskChartSwitches, type ChartSwitch } from './desk-chart-switches';
import { notSavedKey } from './desk-settings';
import { perpsSettingsCopy, type PlainSettingsKey } from './settings-copy';
import { CheckRow, RadioRow, ResetKey, SwitchRow as Row } from './overlay-parts';

export type ChartPage = 'chart-display' | 'chart-price' | 'chart-data' | 'chart-trading';

type Copy = ReturnType<typeof perpsSettingsCopy.useCopy>['t'];
type Key = PlainSettingsKey;
type Write = () => Promise<{ ok: true } | { ok: false; code: string }>;
type Chart = ReturnType<typeof useDeskChartSwitches>;
type LookPatch = Parameters<Chart['setLook']>[0];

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
  'chart-trading': {
    switches: [],
    look: ['openOrders', 'orderKinds', 'openPositions', 'pnlUnit', 'stackLabels', 'optionOrders', 'optionPositions'],
  },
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
    if (!done.ok) setProblem(t(notSavedKey(done.code)));
  };
  if (record.status === 'signed-out')
    return (
      <div data-testid="perps-settings-chart-signed-out">
        <p>{t('Chart signed out')}</p>
        <ButtonLink tone="secondary" size="sm" href={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}>
          {t('Chart sign in')}
        </ButtonLink>
      </div>
    );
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
    <div data-testid={`perps-settings-${page}`} className="lo-chart-rows">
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

function NotDrawnRow({ t, id, label, note, plain }: { t: Copy; id: ChartSwitch; label: Key; note: Key; plain?: boolean }) {
  return (
    <Row
      plain={plain}
      label={t(label)}
      help={t(note)}
      why={t(note)}
      checked={false}
      disabled
      onChange={() => undefined}
      testId={`perps-settings-chart-${id}`}
    />
  );
}

function SwitchRow({ t, chart, sw, id, label, note, plain = false }: Parts & { id: ChartSwitch; label: Key; note: Key; plain?: boolean }) {
  return (
    <Row
      plain={plain}
      label={t(label)}
      help={t(note)}
      checked={chart.switches[id]}
      onChange={(next) => sw(id, next)}
      testId={`perps-settings-chart-${id}`}
    />
  );
}

type LookSwitch = { [K in keyof ChartLook]: ChartLook[K] extends boolean ? K : never }[keyof ChartLook];

function lookPatch(id: LookSwitch, on: boolean): LookPatch {
  const patch: LookPatch = {};
  patch[id] = on;
  return patch;
}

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

function CandleColours({ t, chart, look }: Parts) {
  const { accessibleColours } = usePreferences();
  const [open, setOpen] = useState<{ part: CandlePart; side: 'up' | 'down' } | null>(null);
  const why = useId();
  const closeToSquare = (from: Element) => {
    setOpen(null);
    from.closest('.lo-swatch-slot')?.querySelector<HTMLElement>('.lo-swatch')?.focus();
  };
  const closeOnEscape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open) return;
    e.preventDefault();
    e.stopPropagation();
    closeToSquare(e.currentTarget);
  };
  const pick = (part: CandlePart, side: 'up' | 'down', colour: CandleColour) => {
    const pair = chart.look.candleColours[part];
    if (pair[side === 'up' ? 'down' : 'up'] === colour) return;
    look({ candleColours: { ...chart.look.candleColours, [part]: { ...pair, [side]: colour } } });
  };
  return (
    <fieldset className="lo-field lo-settings-part lo-colours" data-testid="perps-settings-chart-colours">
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
                      onKeyDown={closeOnEscape}
                    >
                      <span className="lo-swatch-chip" style={{ background: `var(${CANDLE_COLOUR_TOKEN[pair[side]]})` }} />
                    </Button>
                    {isOpen ? (
                      <span
                        className="lo-color-popover"
                        role="group"
                        aria-label={t('Colour grid', { part: t(label) })}
                        data-testid="perps-settings-colour-grid"
                        onKeyDown={closeOnEscape}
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
                            onClick={(e) => {
                              closeToSquare(e.currentTarget);
                              pick(part, side, colour);
                            }}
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
        <OnlyOn on="phone">
          <NotDrawnRow t={parts.t} id="showName" label="Symbol name" note="Symbol name note" plain />
        </OnlyOn>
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
        <div className="lo-radio-tip">
          <CheckRow
            checked={chart.look.optionPositions}
            disabled={!chart.look.openPositions}
            onChange={(optionPositions) => look({ optionPositions })}
            testId="perps-settings-chart-optionPositions"
          >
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
      <OnlyOn on="phone">
        <div className="lo-settings-part">
          <NotDrawnRow t={parts.t} id="orderButton" label="Order button" note="Order button note" />
        </div>
      </OnlyOn>
    </>
  );
}
