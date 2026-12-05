/**
 * The desk's keyboard shortcuts, in groups: the keys that work today, each where it works, under the switch that turns
 * the desk's single keys off (the account's `deskKeys`, also in Settings → Display). The trading keys and
 * the Settings key are `trading-keys.ts`. Opened from the settings
 * menu and from the top bar's Hotkeys entry; its groups are a rail down its start, the chosen group's keys beside it. The full chart's view keys are `chart-keys.ts`; the drawing keys are the
 * drawing tools' own (`charts/drawings/useDrawings.ts`).
 */
import { Fragment, useState, type KeyboardEvent } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Dialog, isRightToLeft, nextTabIndex, readingArrow } from '@intafaced/ui/lit/templates';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { perpsSettingsCopy } from './settings-copy';
import { SwitchRow } from './overlay-parts';

type Copy = ReturnType<typeof perpsSettingsCopy.useCopy>['t'];
/** Every word without a value to fill in. */
type Key = Exclude<Parameters<Copy>[0], 'Not saved' | 'Key flatten' | 'Colour of up' | 'Colour of down' | 'Colour grid' | 'Colour taken'>;
type Tab = 'general' | 'trading' | 'chart';

/** One shortcut: its words, and the ways to press it (each a list of keys pressed together). */
interface Shortcut {
  /** Its words; the flatten key's name the market it acts on. */
  what: Key | 'Key flatten';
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
          ways: [[ALT, '←'], ['→']],
        },
        { what: 'Key jump layout', ways: [[ALT, '1–8']] },
        { what: 'Key new layout', ways: [[ALT, 'N']] },
      ],
    },
    {
      title: 'Section widgets',
      note: 'Widgets note',
      keys: [
        { what: 'Key switch panel', ways: [['Shift', '↑'], ['↓'], ['←'], ['→']] },
        { what: 'Key search', ways: [['/'], [MOD, 'K']] },
      ],
    },
    {
      title: 'Section menus',
      keys: [
        { what: 'Key settings', ways: [[',']] },
        { what: 'Key shortcuts', ways: [[MOD, '/']] },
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

/**
 * `keyMarket`: the market the trading keys act on now (the chart, ladder or asset panel in use, else the desk's).
 * `returnTo`: where focus goes back to when the sheet closes.
 */
export function ShortcutsDialog({
  keyMarket,
  onClose,
  returnTo,
}: {
  keyMarket: string;
  onClose: () => void;
  returnTo?: () => HTMLElement | null;
}) {
  const { t } = perpsSettingsCopy.useCopy();
  const [tab, setTab] = useState<Tab>('general');
  const { deskKeys } = usePreferences();
  const moveTab = (event: KeyboardEvent<HTMLElement>) => {
    const deskShortcut = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
    if (deskShortcut) return;
    const list = event.currentTarget;
    const at = TABS.findIndex((item) => item.id === tab);
    const next = nextTabIndex(at, readingArrow(event.key, isRightToLeft(list)), TABS.length);
    if (next === null) return;
    event.preventDefault();
    setTab(TABS[next]!.id);
    list.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <Dialog
      title={t('Shortcuts title')}
      closeLabel={t('Shortcuts close')}
      onClose={onClose}
      pressOutside
      returnTo={returnTo}
      data-testid="perps-shortcuts"
    >
      <SwitchRow
        label={t('Single keys')}
        help={t('Single keys note')}
        checked={deskKeys}
        onChange={(next) => savePreferences({ deskKeys: next })}
        testId="perps-shortcuts-desk-keys"
      />
      {deskKeys ? null : (
        <p className="lo-disclosure" role="status" data-testid="perps-shortcuts-keys-off">
          {t('Single keys off')}
        </p>
      )}
      <div className="lo-shortcuts-body">
        <div className="lo-tabs" role="tablist" aria-label={t('Shortcut groups')} onKeyDown={moveTab}>
          {TABS.map((item) => (
            <Button
              key={item.id}
              tone="bare"
              className="lo-tab"
              role="tab"
              aria-selected={item.id === tab}
              tabIndex={item.id === tab ? 0 : -1}
              data-testid={`perps-shortcuts-tab-${item.id}`}
              onClick={() => setTab(item.id)}
            >
              {t(item.label)}
            </Button>
          ))}
        </div>
        <section className="lo-tab-panels" role="tabpanel" aria-label={t(TABS.find((item) => item.id === tab)!.label)}>
          {SHORTCUTS[tab].map((group) => (
            <div key={group.title} className="lo-kb-section" data-testid="perps-shortcuts-group">
              <h3 className="lo-kb-title">{t(group.title)}</h3>
              <dl>
                {group.keys.map((key) => (
                  <div key={key.what} className="lo-kb-row">
                    <dt className="lo-kb-label">{key.what === 'Key flatten' ? t('Key flatten', { symbol: keyMarket }) : t(key.what)}</dt>
                    <dd className="lo-keys">
                      {key.ways.map((way, index) => (
                        <Fragment key={way.join('+')}>
                          {index > 0 ? <span className="lo-key-or">{t('or')}</span> : null}
                          {way.map((one) => (
                            <kbd key={one} className="lo-key">
                              {one}
                            </kbd>
                          ))}
                        </Fragment>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
              {group.note ? <p className="lo-disclosure">{t(group.note)}</p> : null}
            </div>
          ))}
        </section>
      </div>
    </Dialog>
  );
}
