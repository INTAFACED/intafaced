/**
 * The desk's keyboard shortcuts, in groups: the keys that work today, each where it works. The trading keys and
 * the Settings key are `trading-keys.ts`. Opened from the settings
 * menu and from the top bar's Hotkeys entry. The full chart's view keys are `chart-keys.ts`; the drawing keys are the
 * drawing tools' own (`charts/drawings/useDrawings.ts`).
 */
import { Fragment, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { perpsSettingsCopy } from './settings-copy';
import './desk-chart-settings.css';

type Copy = ReturnType<typeof perpsSettingsCopy.useCopy>['t'];
/** Every word without a value to fill in. */
type Key = Exclude<Parameters<Copy>[0], 'Not saved'>;
type Tab = 'general' | 'trading' | 'chart';

/** One shortcut: its words, and the ways to press it (each a list of keys pressed together). */
interface Shortcut {
  what: Key;
  ways: readonly (readonly string[])[];
}
interface Group {
  title: Key;
  note?: Key;
  keys: readonly Shortcut[];
}

const MOD = 'Ctrl or ⌘';
const ALT = 'Option or Alt';

const SHORTCUTS: Record<Tab, readonly Group[]> = {
  general: [
    {
      title: 'Section layout',
      note: 'Layout note',
      keys: [
        {
          what: 'Key cycle layout',
          ways: [
            [ALT, '←'],
            [ALT, '→'],
          ],
        },
        { what: 'Key jump layout', ways: [[ALT, '1–8']] },
        { what: 'Key new layout', ways: [[ALT, 'N']] },
      ],
    },
    {
      title: 'Section menus',
      keys: [
        { what: 'Key settings', ways: [[',']] },
        { what: 'Key close', ways: [['Esc']] },
      ],
    },
  ],
  trading: [
    {
      title: 'Section orders',
      note: 'Order keys note',
      keys: [
        { what: 'Key buy market', ways: [['B']] },
        { what: 'Key sell market', ways: [['S']] },
        { what: 'Key buy limit', ways: [['Shift', 'B']] },
        { what: 'Key sell limit', ways: [['Shift', 'S']] },
        { what: 'Key size', ways: [['Shift', 'Q']] },
        { what: 'Key flatten', ways: [['F']] },
      ],
    },
  ],
  chart: [
    {
      title: 'Section drawings',
      note: 'Drawings note',
      keys: [
        { what: 'Key delete', ways: [['Delete'], ['Backspace']] },
        { what: 'Key undo', ways: [[MOD, 'Z']] },
        {
          what: 'Key redo',
          ways: [
            [MOD, 'Y'],
            [MOD, 'Shift', 'Z'],
          ],
        },
        { what: 'Key cancel', ways: [['Esc']] },
      ],
    },
    {
      title: 'Section full chart',
      note: 'Full chart note',
      keys: [
        { what: 'Key pan', ways: [['←'], ['→']] },
        { what: 'Key zoom', ways: [['+'], ['−']] },
        { what: 'Key home', ways: [['Home']] },
      ],
    },
  ],
};

const TABS: readonly { id: Tab; label: Key }[] = [
  { id: 'general', label: 'Tab general' },
  { id: 'trading', label: 'Tab trading' },
  { id: 'chart', label: 'Tab chart' },
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const { t } = perpsSettingsCopy.useCopy();
  const [tab, setTab] = useState<Tab>('chart');
  return (
    <Dialog title={t('Shortcuts title')} closeLabel={t('Shortcuts close')} onClose={onClose} data-testid="perps-shortcuts">
      <div className="pds-body">
        <nav className="pds-nav" aria-label={t('Shortcut groups')}>
          <div className="pds-nav-group">
            {TABS.map((item) => (
              <Button
                key={item.id}
                tone="quiet"
                size="sm"
                aria-current={item.id === tab ? 'page' : undefined}
                data-testid={`perps-shortcuts-tab-${item.id}`}
                onClick={() => setTab(item.id)}
              >
                {t(item.label)}
              </Button>
            ))}
          </div>
        </nav>
        <section className="pds-content pks-page" aria-label={t(TABS.find((item) => item.id === tab)!.label)}>
          {SHORTCUTS[tab].map((group) => (
            <div key={group.title} className="pks-group" data-testid="perps-shortcuts-group">
              <h3 className="pds-title">{t(group.title)}</h3>
              {group.note ? <p className="lt-note">{t(group.note)}</p> : null}
              <dl className="pks-list">
                {group.keys.map((key) => (
                  <div key={key.what} className="pks-row">
                    <dt>{t(key.what)}</dt>
                    <dd className="pks-keys">
                      {key.ways.map((way, index) => (
                        <Fragment key={way.join('+')}>
                          {index > 0 ? <span className="lt-note">{t('or')}</span> : null}
                          {way.map((one) => (
                            <kbd key={one}>{one}</kbd>
                          ))}
                        </Fragment>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </section>
      </div>
    </Dialog>
  );
}
