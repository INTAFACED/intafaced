import { Fragment, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { tabKeys } from '../../../../shared/tab-keys';
import { savePreferences, usePreferences } from '../../../../shared/preferences';
import { perpsSettingsCopy, type PlainSettingsKey } from './settings-copy';
import { ResetKey, SwitchRow } from './overlay-parts';
import { keptSettings, notSavedKey, useDeskSettingsRecord } from './desk-settings';
import {
  KEY_ACTION_WORDS,
  boundKey,
  freeSizeKeys,
  keyParts,
  keyRefusalOf,
  recordedKey,
  withDefaultKeys,
  withDeskKey,
  type DeskKey,
  type DeskKeyAction,
  type KeyMarket,
  type KeyRefusal,
} from './desk-keys';
import { QUICK_TOOLS } from './drawing-keys';
import { MODIFIERS } from './modifier-keys';
import { deskName } from '../../venue/desk-name';

type Key = PlainSettingsKey;
const MARKET_KEYS = { 'Key flatten': 'flatten', 'Key close position': 'closePosition', 'Key cancel orders': 'cancelOrders' } as const;
type MarketKey = keyof typeof MARKET_KEYS;
const namesMarket = (what: string): what is MarketKey => what in MARKET_KEYS;
type Tab = 'general' | 'trading' | 'chart';

interface Shortcut {
  what: Key | MarketKey;
  ways: readonly (readonly string[])[];
  action?: DeskKeyAction;
  sizeKeys?: true;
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
        { what: 'Key switch panel', ways: [['Shift', '↑ ↓ ← →']] },
        { what: 'Key select row', ways: [['↑'], ['↓']] },
        { what: 'Key move handle', ways: [['↑ ↓ ← →']] },
        { what: 'Key search', ways: [['/'], [MOD, 'K']] },
      ],
    },
    {
      title: 'Section watchlist',
      keys: [
        { what: 'Key list move', ways: [[ALT, '↑ ↓']] },
        { what: 'Key list remove', ways: [['Delete'], ['Backspace']] },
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
        { what: 'Key size keys', ways: [], sizeKeys: true },
        { what: 'Key flatten', ways: [], action: 'flatten' },
        { what: 'Key close position', ways: [], action: 'closePosition' },
        { what: 'Key cancel orders', ways: [], action: 'cancelOrders' },
      ],
    },
    {
      title: 'Section position row',
      keys: [
        { what: 'Key row stop', ways: [['S']] },
        { what: 'Key row stop step', ways: [['↑'], ['↓']] },
        { what: 'Key row stop big step', ways: [['Shift', '↑ ↓']] },
        { what: 'Key row stop entry', ways: [['E']] },
        { what: 'Key row stop distance', ways: [['S']] },
        { what: 'Key row stop review', ways: [['↵']] },
        { what: 'Key row stop wider', ways: [['Shift', '↵']] },
        { what: 'Key row stop undo', ways: [['Esc']] },
        { what: 'Key row size', ways: [['0–9']] },
        { what: 'Key row size next', ways: [['Tab']] },
      ],
    },
    {
      title: 'Section book',
      keys: [
        { what: 'Key book step', ways: [['↑'], ['↓']] },
        { what: 'Key book side', ways: [['←'], ['→']] },
        { what: 'Key book centre', ways: [['Home']] },
      ],
    },
  ],
  chart: [
    {
      title: 'Section drawings',
      keys: [
        ...QUICK_TOOLS.map(({ tool, code }) => ({ what: `Key tool ${tool}` as const, ways: [[ALT, code.replace('Key', '')]] })),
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
  keyMarket: KeyMarket;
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
  const [said, setSaid] = useState<{ text: string; problem: boolean; at: DeskKeyAction | null } | null>(null);
  const [offer, setOffer] = useState<{ action: DeskKeyAction; key: DeskKey } | null>(null);
  const wordsOf = (what: Key | MarketKey) => (namesMarket(what) ? t(what, { symbol: deskName(keyMarket.symbol) }) : t(what));
  const worksHere = ({ what }: Shortcut) => !namesMarket(what) || keyMarket.acts.includes(MARKET_KEYS[what]);
  const nameOf = (action: DeskKeyAction) => wordsOf(KEY_ACTION_WORDS[action]);
  const shown = (key: DeskKey) => keyParts(key, ALT).join('+');
  const write = async (next: Parameters<typeof change>[0], done: string, at: DeskKeyAction | null) => {
    const result = await change(next);
    setSaid(result.ok ? { text: done, problem: false, at } : { text: t(notSavedKey(result.code)), problem: true, at });
  };
  const start = (action: DeskKeyAction) => {
    setOffer(null);
    setSaid({ text: t('Key recording note', { action: nameOf(action) }), problem: false, at: action });
    setRecording(action);
  };
  const stop = () => {
    setRecording(null);
    setOffer(null);
  };
  const give = (action: DeskKeyAction, key: DeskKey) => {
    const refused = keyRefusalOf(keys, action, key);
    const again = offer?.action === action && shown(offer.key) === shown(key);
    if (refused?.kind === 'held' && again) {
      const { by } = refused;
      stop();
      const taken = t('Key taken over', { action: nameOf(action), keys: shown(key), holder: nameOf(by) });
      return void write((now) => withDeskKey(withDeskKey(now, by, null), action, key), taken, action);
    }
    if (refused) {
      setOffer(refused.kind === 'held' ? { action, key } : null);
      return setSaid({ text: refusalText(refused, key), problem: true, at: action });
    }
    stop();
    void write((now) => withDeskKey(now, action, key), t('Key saved', { action: nameOf(action), keys: shown(key) }), action);
  };
  const refusalText = (refused: KeyRefusal, key: DeskKey) => {
    switch (refused.kind) {
      case 'held':
        return t('Key refused held', { pressed: shown(key), holder: nameOf(refused.by) });
      case 'alt_needed':
        return t('Key refused alt needed', { alt: ALT });
      case 'alt_refused':
        return t('Key refused alt refused', { alt: ALT });
      case 'key_kept':
        return t('Key refused kept');
    }
  };
  const record1 = (action: DeskKeyAction) => (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.key === 'Escape') {
      stop();
      setSaid(null);
      return;
    }
    if (e.code === 'Delete' || e.code === 'Backspace') {
      stop();
      void write((now) => withDeskKey(now, action, null), t('Key cleared', { action: nameOf(action) }), action);
      return;
    }
    const key = recordedKey(e.nativeEvent);
    if (key === null) return;
    if (key === 'modified') {
      setOffer(null);
      return setSaid({ text: t('Key refused modified'), problem: true, at: action });
    }
    give(action, key);
  };
  const note = (at: DeskKeyAction | null) =>
    said && said.at === at ? (
      <p
        role={said.problem ? 'alert' : 'status'}
        className={at ? 'lo-disclosure lo-key-note' : 'lo-disclosure'}
        data-problem={said.problem || undefined}
        data-testid={said.problem ? 'perps-shortcuts-key-problem' : 'perps-shortcuts-key-said'}
      >
        {said.text}
      </p>
    ) : null;
  return (
    <Dialog
      title={t('Shortcuts title')}
      closeLabel={t('Shortcuts close')}
      onClose={onClose}
      pressOutside
      returnTo={returnTo}
      data-testid="perps-shortcuts"
    >
      <div className="lo-shortcuts-lead">
        <SwitchRow
          label={t('Single keys')}
          why={t('Single keys note')}
          checked={deskKeys}
          onChange={(next) => savePreferences({ deskKeys: next })}
          testId="perps-shortcuts-desk-keys"
        />
        {deskKeys ? null : (
          <p className="lo-disclosure" role="status" data-testid="perps-shortcuts-keys-off">
            {t('Single keys off')}
          </p>
        )}
      </div>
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
              onClick={() => {
                setSaid(null);
                setTab(item.id);
              }}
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
                {group.keys.filter(worksHere).map((key) => (
                  <div key={key.what} className="lo-kb-row">
                    <dt className="lo-kb-label">{wordsOf(key.what)}</dt>
                    <dd className="lo-keys" data-testid={key.action ? `perps-shortcuts-key-${key.action}` : undefined}>
                      {key.action ? (
                        <BoundRow
                          action={key.action}
                          bound={boundKey(keys, key.action)}
                          recording={recording === key.action}
                          writable={writable}
                          name={nameOf(key.action)}
                          onStart={() => start(key.action!)}
                          onStop={() => recording === key.action && stop()}
                          onKey={record1(key.action)}
                        />
                      ) : null}
                      {(key.sizeKeys ? [freeSizeKeys(keys).flatMap((one) => (one ? keyParts(one, ALT) : []))] : key.ways).map(
                        (way, index) => (
                          <Fragment key={way.join('+')}>
                            {index > 0 ? <span className="lo-key-or">{t('or')}</span> : null}
                            {way.map((one) => (
                              <kbd key={one} className="lo-key">
                                {one}
                              </kbd>
                            ))}
                          </Fragment>
                        ),
                      )}
                    </dd>
                    {key.action ? <dd className="lo-key-said">{note(key.action)}</dd> : null}
                  </div>
                ))}
              </dl>
            </div>
          ))}
          {note(null)}
          {tab === 'chart' ? null : (
            <ResetKey
              testId="perps-shortcuts-keys-default"
              onClick={() => {
                stop();
                void write(withDefaultKeys, t('Keys restored'), null);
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
