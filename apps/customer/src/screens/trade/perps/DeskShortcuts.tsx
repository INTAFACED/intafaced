/**
 * The desk's keyboard shortcuts, in groups: the keys that work today, each where it works, under the switch that turns
 * every desk key off but Ctrl or ⌘ with / (the account's `deskKeys`, also in Settings → Display). A key with a Change
 * button is one the person can change or take away (desk-keys.ts, kept with the account): the next press is the new key,
 * refused when the browser or a fixed desk key keeps it, or another action holds it (named, never swapped). The trading
 * keys and the Settings key are `trading-keys.ts`. Opened from the settings
 * menu and from the top bar's Hotkeys entry; its groups are a rail down its start, the chosen group's keys beside it. The full chart's view keys are `chart-keys.ts`; the drawing keys are the
 * drawing tools' own (`charts/drawings/useDrawings.ts`).
 */
import { Fragment, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { tabKeys } from '../../../shared/tab-keys';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { perpsSettingsCopy, type PlainSettingsKey } from './settings-copy';
import { ResetKey, SwitchRow } from './overlay-parts';
import { keptSettings, useDeskSettingsRecord } from './desk-settings';
import {
  boundKey,
  keyParts,
  keyRefusalOf,
  recordedKey,
  withDefaultKeys,
  withDeskKey,
  type DeskKey,
  type DeskKeyAction,
  type KeyRefusal,
} from './desk-keys';
import { MODIFIERS } from './modifier-keys';

/** Every word without a value to fill in. */
type Key = PlainSettingsKey;
type Tab = 'general' | 'trading' | 'chart';

/** One shortcut: its words, and the ways to press it (each a list of keys pressed together). */
interface Shortcut {
  /** Its words; the flatten key's name the market it acts on. */
  what: Key | 'Key flatten';
  ways: readonly (readonly string[])[];
  /** The action whose key this is, when a person can change it: its key is then the person's own, not `ways`. */
  action?: DeskKeyAction;
}
interface Group {
  title: Key;
  note?: Key;
  keys: readonly Shortcut[];
}

const MOD = MODIFIERS.mod;
const ALT = MODIFIERS.alt;

const SHORTCUTS: Record<Tab, readonly Group[]> = {
  general: [
    {
      title: 'Section layout',
      note: 'Layout note',
      keys: [
        { what: 'Key previous layout', ways: [], action: 'previousLayout' },
        { what: 'Key next layout', ways: [], action: 'nextLayout' },
        { what: 'Key jump layout', ways: [[ALT, '1–8']] },
        { what: 'Key new layout', ways: [], action: 'newLayout' },
      ],
    },
    {
      title: 'Section widgets',
      note: 'Widgets note',
      keys: [
        { what: 'Key switch panel', ways: [['Shift', '↑'], ['↓'], ['←'], ['→']] },
        { what: 'Key select row', ways: [['↑'], ['↓']] },
        { what: 'Key search', ways: [['/'], [MOD, 'K']] },
      ],
    },
    {
      title: 'Section menus',
      keys: [
        { what: 'Key settings', ways: [], action: 'settings' },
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
        { what: 'Key buy market', ways: [], action: 'buyMarket' },
        { what: 'Key sell market', ways: [], action: 'sellMarket' },
        { what: 'Key buy limit', ways: [], action: 'buyLimit' },
        { what: 'Key sell limit', ways: [], action: 'sellLimit' },
        { what: 'Key size', ways: [], action: 'focusSize' },
        { what: 'Key flatten', ways: [], action: 'flatten' },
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
const TAB_IDS = TABS.map((item) => item.id);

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
  const { record, change } = useDeskSettingsRecord();
  const keys = keptSettings(record).keys;
  const writable = record.status === 'ready' || record.status === 'signed-out';
  const [recording, setRecording] = useState<DeskKeyAction | null>(null);
  const [said, setSaid] = useState<{ text: string; problem: boolean } | null>(null);
  const nameOf = (action: DeskKeyAction) => {
    const row = ACTION_ROWS[action];
    return row === 'Key flatten' ? t('Key flatten', { symbol: keyMarket }) : t(row);
  };
  const shown = (key: DeskKey) => keyParts(key, ALT).join('+');
  const write = async (next: Parameters<typeof change>[0], done: string) => {
    const result = await change(next);
    setSaid(result.ok ? { text: done, problem: false } : { text: t('Not saved', { code: result.code }), problem: true });
  };
  const give = (action: DeskKeyAction, key: DeskKey) => {
    const refused = keyRefusalOf(keys, action, key);
    if (refused) return setSaid({ text: refusalText(refused), problem: true });
    setRecording(null);
    void write((now) => withDeskKey(now, action, key), t('Key saved', { action: nameOf(action), keys: shown(key) }));
  };
  const refusalText = (refused: KeyRefusal | { kind: 'modified' }) => {
    switch (refused.kind) {
      case 'held':
        return t('Key refused held', { holder: nameOf(refused.by) });
      case 'alt_needed':
        return t('Key refused alt needed');
      case 'alt_refused':
        return t('Key refused alt refused');
      case 'key_kept':
        return t('Key refused kept');
      case 'modified':
        return t('Key refused modified');
    }
  };
  /** The recording key's own press: it never reaches the desk's keys, the dialog's Esc or the shortcuts' own key. */
  const record1 = (action: DeskKeyAction) => (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.key === 'Escape') {
      setRecording(null);
      setSaid(null);
      return;
    }
    if (e.code === 'Delete' || e.code === 'Backspace') {
      setRecording(null);
      void write((now) => withDeskKey(now, action, null), t('Key cleared', { action: nameOf(action) }));
      return;
    }
    const key = recordedKey(e.nativeEvent);
    if (key === null) return;
    if (key === 'modified') return setSaid({ text: refusalText({ kind: 'modified' }), problem: true });
    give(action, key);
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
        <div className="lo-tabs" role="tablist" aria-label={t('Shortcut groups')} onKeyDown={tabKeys(TAB_IDS, tab, setTab)}>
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
                    <dd className="lo-keys" data-testid={key.action ? `perps-shortcuts-key-${key.action}` : undefined}>
                      {key.action ? (
                        <BoundRow
                          action={key.action}
                          bound={boundKey(keys, key.action)}
                          recording={recording === key.action}
                          writable={writable}
                          name={nameOf(key.action)}
                          onStart={() => {
                            setSaid({ text: t('Key recording note', { action: nameOf(key.action!) }), problem: false });
                            setRecording(key.action!);
                          }}
                          onStop={() => setRecording((now) => (now === key.action ? null : now))}
                          onKey={record1(key.action)}
                        />
                      ) : null}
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
          {tab === 'chart' ? null : <p className="lo-disclosure">{t('Keys fixed note')}</p>}
          {said ? (
            <p
              role={said.problem ? 'alert' : 'status'}
              className="lo-disclosure"
              data-testid={said.problem ? 'perps-shortcuts-key-problem' : 'perps-shortcuts-key-said'}
            >
              {said.text}
            </p>
          ) : null}
          {tab === 'chart' ? null : (
            <ResetKey
              testId="perps-shortcuts-keys-default"
              onClick={() => {
                setRecording(null);
                void write(withDefaultKeys, t('Keys restored'));
              }}
            >
              {t('Keys default')}
            </ResetKey>
          )}
        </section>
      </div>
    </Dialog>
  );
}

/** Each changeable action's words in the list. */
const ACTION_ROWS: Record<DeskKeyAction, Key | 'Key flatten'> = {
  buyMarket: 'Key buy market',
  sellMarket: 'Key sell market',
  buyLimit: 'Key buy limit',
  sellLimit: 'Key sell limit',
  focusSize: 'Key size',
  flatten: 'Key flatten',
  settings: 'Key settings',
  previousLayout: 'Key previous layout',
  nextLayout: 'Key next layout',
  newLayout: 'Key new layout',
};

/**
 * One changeable key: its keys drawn as today, the whole of them one key that takes the next press (the row keeps the
 * redesign's one line). While it waits, the key says so; Delete or Backspace takes the action's key away, Esc keeps it.
 */
function BoundRow({
  action,
  bound,
  recording,
  writable,
  name,
  onStart,
  onStop,
  onKey,
}: {
  action: DeskKeyAction;
  bound: DeskKey | null;
  recording: boolean;
  writable: boolean;
  name: string;
  onStart: () => void;
  onStop: () => void;
  onKey: (e: ReactKeyboardEvent<HTMLButtonElement>) => void;
}) {
  const { t } = perpsSettingsCopy.useCopy();
  const now = bound ? keyParts(bound, ALT) : null;
  return (
    <Button
      tone="bare"
      className="lo-key-edit"
      disabled={!writable}
      aria-label={recording ? t('Key recording', { action: name }) : t('Key change label', { action: name })}
      aria-pressed={recording}
      autoFocus={recording}
      onKeyDown={recording ? onKey : undefined}
      onBlur={recording ? onStop : undefined}
      onClick={recording ? onStop : onStart}
      data-testid={`perps-shortcuts-change-${action}`}
    >
      {recording ? (
        <kbd className="lo-key" data-recording="">
          {t('Key press')}
        </kbd>
      ) : now ? (
        now.map((one) => (
          <kbd key={one} className="lo-key">
            {one}
          </kbd>
        ))
      ) : (
        <span className="lo-key-or">{t('Key none')}</span>
      )}
    </Button>
  );
}
