/**
 * The settings dialog's Chart pages (Display, Price, Data, Trading): the chart settings the desk's chart already has,
 * held with the account (`trade.desk.settings`) and carried over from this device's on the first read. A switch the
 * desk's chart does not draw is shown off with the reason, never hidden and never pretending.
 */
import { useState } from 'react';
import { Button, Switch } from '@intafaced/ui/lit';
import { useDeskChartSwitches, type ChartSwitch } from './desk-chart-switches';
import { perpsSettingsCopy } from './settings-copy';
import './desk-chart-settings.css';

export type ChartPage = 'chart-display' | 'chart-price' | 'chart-data' | 'chart-trading';

type Copy = ReturnType<typeof perpsSettingsCopy.useCopy>['t'];
/** Every word without a value to fill in. */
type Key = Exclude<Parameters<Copy>[0], 'Not saved'>;

/** One switch on a page: its setting, its words, and whether the desk's chart draws it. */
interface Row {
  key: ChartSwitch;
  label: Key;
  note: Key;
  drawn: boolean;
}
interface Section {
  title?: Key;
  rows: readonly Row[];
}

const CHART_PAGES: Record<ChartPage, { sections: readonly Section[]; note?: Key }> = {
  'chart-display': {
    sections: [
      {
        rows: [
          { key: 'gridLines', label: 'Gridlines', note: 'Gridlines note', drawn: true },
          { key: 'alertLevels', label: 'Show alerts', note: 'Show alerts note', drawn: false },
        ],
      },
    ],
  },
  'chart-price': {
    sections: [
      {
        title: 'Scales',
        rows: [
          { key: 'priceScale', label: 'Price scale', note: 'Price scale note', drawn: true },
          { key: 'logScale', label: 'Log scale', note: 'Log scale note', drawn: true },
        ],
      },
      { title: 'Markers', rows: [{ key: 'showName', label: 'Symbol name', note: 'Symbol name note', drawn: false }] },
    ],
  },
  'chart-data': {
    sections: [
      {
        title: 'Status line',
        rows: [
          { key: 'showTime', label: 'Status time', note: 'Status time note', drawn: true },
          { key: 'showChange', label: 'Status change', note: 'Status change note', drawn: true },
        ],
      },
      { title: 'Scales', rows: [{ key: 'timeScale', label: 'Time scale', note: 'Time scale note', drawn: true }] },
    ],
    note: 'Data note',
  },
  'chart-trading': {
    sections: [{ rows: [{ key: 'orderButton', label: 'Order button', note: 'Order button note', drawn: false }] }],
    note: 'Trading note',
  },
};

export function ChartSettingsPage({ page }: { page: ChartPage }) {
  const { t } = perpsSettingsCopy.useCopy();
  const { record, switches, set, reset } = useDeskChartSwitches();
  const [problem, setProblem] = useState<string | null>(null);
  const write = async (run: () => Promise<{ ok: true } | { ok: false; code: string }>) => {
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
  const { sections, note } = CHART_PAGES[page];
  const keys = sections.flatMap((section) => section.rows.filter((row) => row.drawn).map((row) => row.key));
  return (
    <div className="pds-page pcs-page" data-testid={`perps-settings-${page}`}>
      {sections.map((section, index) => (
        <div key={section.title ?? index} className="pcs-section">
          {section.title ? <h3 className="pds-title">{t(section.title)}</h3> : null}
          {section.rows.map((row) => (
            <div key={row.key} className="pds-row" data-drawn={row.drawn ? 'yes' : 'no'}>
              <div className="pds-row-words">
                <span className="pds-row-label">{t(row.label)}</span>
                <span className="lt-note">{t(row.note)}</span>
              </div>
              <Switch
                label={t(row.label)}
                checked={row.drawn ? switches[row.key] : false}
                disabled={!row.drawn}
                onChange={(next) => void write(() => set(row.key, next))}
                data-testid={`perps-settings-chart-${row.key}`}
              />
            </div>
          ))}
        </div>
      ))}
      {note ? <p className="lt-note">{t(note)}</p> : null}
      <p className="lt-note">{t('Chart kept')}</p>
      {problem ? (
        <p role="alert" className="lt-note" data-testid="perps-settings-chart-problem">
          {problem}
        </p>
      ) : null}
      {keys.length > 0 ? (
        <div className="pds-reset">
          <Button size="sm" data-testid={`perps-settings-${page}-reset`} onClick={() => void write(() => reset(keys))}>
            {t('Reset')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
