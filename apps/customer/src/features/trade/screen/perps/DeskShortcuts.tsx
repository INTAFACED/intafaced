import { Fragment, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { tabKeys } from '../../../../shared/tab-keys';
import { savePreferences, usePreferences } from '../../../../shared/preferences';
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

type Key = PlainSettingsKey;
type Tab = 'general' | 'trading' | 'chart';

interface Shortcut {
  what: Key | 'Key flatten';
  ways: readonly (readonly string[])[];
  action?: DeskKeyAction;
}
interface Group {
  title: Key;
  keys: readonly Shortcut[];
}

const MOD = MODIFIERS.mod;
const ALT = MODIFIERS.alt;

const SHORTCUTS: Record<Tab, readonly Group[]> = {
  general: [
    {
      title: 'Section layout',
      keys: [
        { what: 'Key previous layout', ways: [], action: 'previousLayout' },
        { what: 'Key next layout', ways: [], action: 'nextLayout' },
        { what: 'Key jump layout', ways: [[ALT, '1–8']] },
        { what: 'Key new layout', ways: [], action: 'newLayout' },
      ],
    },
    {
      title: 'Section widgets',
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
            </div>
          ))}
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
