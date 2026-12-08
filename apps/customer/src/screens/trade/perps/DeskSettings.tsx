import { useCallback, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useWhenSet } from '../../../shared/outside';
import { Button, Menu } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import {
  DESK_MARKET_KINDS,
  OPTION_TIMES_IN_FORCE,
  type DeskMarketKind,
  type OptionTimeInForce,
} from '@intafaced/contracts/desk-settings-preferences';
import { timeInForce, type VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import { navigate } from '../../../app/location';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { optionsCopy } from '../options/copy';
import { futuresVenueCopy } from '../futures/venue-copy';
import {
  DISPLAY_DEFAULTS,
  keptSettings,
  useDeskSettingsRecord,
  withOrderDefault,
  withoutOrderDefaults,
  type DeskSettingsRecord,
  type DeskSettingsValue,
} from './desk-settings';
import { perpsSettingsCopy } from './settings-copy';
import { ChartSettingsPage, type ChartPage } from './DeskChartSettings';
import { withDeskReset } from './desk-reset';
import { ShortcutsDialog } from './DeskShortcuts';
import { CheckRow, OverlayIcon, OverlaySelect, ResetKey, SwitchRow } from './overlay-parts';
import { useSettingsKey, useShortcutsKey } from './trading-keys';
import { DeskIcon } from './desk-icons';
import { askedToOpen } from './popover';
import { useDeskPlace } from './places';
import { DailyLossRule } from '../../../features/trade/risk/DailyLossParts';
import { dailyLossCopy } from '../../../features/trade/risk/daily-loss-copy';
import { ConnectDevice } from '../../../features/account';
import { MODIFIERS } from './modifier-keys';
import { SocialAccountPage, SocialPrivacyPage } from './DeskSocial';
import './desk-settings.css';

type Page = 'display' | 'orders' | 'daily-loss' | ChartPage | 'social-privacy' | 'social-account' | 'reset';

/** The settings menu as the redesign draws it: the kit's menu, over 100ms, with the desk's own knob (overlays.css). */
const SETTINGS_MENU_LOOK = { list: 'lt-menu lo-settings-menu', item: 'lt-menu-item', knob: 'lo-switch-knob' };

/**
 * The top bar's settings key: a small menu (Settings, Connect mobile device, Privacy mode, Keyboard shortcuts, Help), the
 * settings dialog it opens, a list of pages at the start and the chosen page beside it, the phone pairing dialog
 * (features/account ConnectDevice) and the keyboard shortcuts. Display and privacy
 * live in the account's view record (`ui.view`, kept in step by AccountViewSync); the order defaults and the chart's
 * settings in its desk settings (`trade.desk.settings`). The daily loss limit is the venue account's own rule, kept by
 * svc-trade (J-derivatives-35): its page is where `/trade/risk/rules` opens, once the wallet that owns the account is
 * connected, so the desk's own Connect stays in reach until then; closed there, the address becomes the desk's own, so
 * a reload doesn't open it again.
 */
/**
 * `container`: the desk's own layer, so the menu keeps the desk's palette. `owner`: the connected wallet, or null.
 * `keyMarket`: the market the trading keys act on now, which the shortcuts sheet names.
 */
export function DeskSettingsKey({
  container,
  owner = null,
  keyMarket,
  folded,
}: {
  container?: React.RefObject<HTMLElement | null>;
  owner?: string | null;
  keyMarket: string;
  /**
   * On a phone the key sits in the top bar's folded menu: a choice that opens a window or leaves the desk folds that menu
   * away (issue 14399, it stayed open over the part tabs once the window closed), and focus goes back to the menu's key.
   */
  folded?: { close: () => void; key: () => HTMLElement | null };
}) {
  const record = useDeskSettingsRecord();
  const { t } = perpsSettingsCopy.useCopy();
  const { hideBalances } = usePreferences();
  const [open, setOpen] = useState<Page | null>(() => (askedToOpen('settings') ? 'display' : null));
  const rules = useDeskPlace() === 'rules';
  const connected = owner !== null;
  useWhenSet<Page>(rules && connected ? 'daily-loss' : null, setOpen);
  const close = () => {
    setOpen(null);
    if (rules) navigate(`/trade/futures${location.search}`, true);
  };
  const [shortcuts, setShortcuts] = useState(false);
  const [pairing, setPairing] = useState(false);
  useSettingsKey(() => setOpen('display'));
  useShortcutsKey(shortcuts, setShortcuts);
  const key = useRef<HTMLButtonElement | null>(null);
  const fold = useRef(folded);
  fold.current = folded;
  const keyBack = useCallback(() => fold.current?.key() ?? key.current, []);
  const folding = (choose: () => void) => () => {
    fold.current?.close();
    choose();
  };
  /**
   * The dialogs are drawn in the desk's layer, not beside the key: on a phone the key sits in the top bar's folded menu,
   * which is hidden while folded, so the comma and Ctrl or ⌘ with / opened a dialog nobody could see.
   */
  const inLayer = (dialog: ReactNode) => (container?.current ? createPortal(dialog, container.current) : dialog);
  return (
    <>
      <Menu
        triggerRef={key}
        label={<DeskIcon name="gear" size={18} />}
        triggerLabel={t('Settings key')}
        tone="bare"
        className="topbar-icon"
        container={container}
        testId="perps-settings-key"
        look={SETTINGS_MENU_LOOK}
        items={[
          {
            key: 'settings',
            icon: <OverlayIcon name="gear" />,
            label: t('Menu settings'),
            onSelect: folding(() => setOpen('display')),
            testId: 'perps-menu-settings',
          },
          {
            key: 'connect-device',
            icon: <OverlayIcon name="phone" />,
            label: t('Menu connect device'),
            onSelect: () => setPairing(true),
            testId: 'perps-menu-connect-device',
          },
          {
            key: 'privacy',
            icon: <OverlayIcon name="privacy" />,
            label: t('Menu privacy'),
            checked: hideBalances,
            onSelect: (next) => savePreferences({ hideBalances: next ?? !hideBalances }),
            testId: 'perps-menu-privacy',
          },
          {
            key: 'shortcuts',
            icon: <OverlayIcon name="keyboard" />,
            label: t('Menu shortcuts'),
            hint: `${MODIFIERS.mod} /`,
            onSelect: folding(() => setShortcuts(true)),
            testId: 'perps-menu-shortcuts',
          },
          {
            key: 'help',
            icon: <OverlayIcon name="help" />,
            label: t('Menu help'),
            onSelect: folding(() => navigate('/support')),
            testId: 'perps-menu-help',
          },
        ]}
      />
      {open
        ? inLayer(<SettingsDialog page={open} setPage={setOpen} onClose={close} record={record} owner={owner} returnTo={keyBack} />)
        : null}
      {pairing ? inLayer(<ConnectDevice onClose={() => setPairing(false)} returnTo={keyBack} />) : null}
      {shortcuts ? inLayer(<ShortcutsDialog keyMarket={keyMarket} onClose={() => setShortcuts(false)} returnTo={keyBack} />) : null}
    </>
  );
}

type PageLabel =
  | 'Page display'
  | 'Page orders'
  | 'Page daily loss'
  | 'Page chart display'
  | 'Page chart price'
  | 'Page chart data'
  | 'Page chart trading'
  | 'Page social privacy'
  | 'Page social account'
  | 'Page reset';
const PAGES: readonly {
  group: 'Group app' | 'Group chart' | 'Group social' | 'Group all';
  items: readonly { id: Page; label: PageLabel }[];
}[] = [
  {
    group: 'Group app',
    items: [
      { id: 'display', label: 'Page display' },
      { id: 'orders', label: 'Page orders' },
      { id: 'daily-loss', label: 'Page daily loss' },
    ],
  },
  {
    group: 'Group chart',
    items: [
      { id: 'chart-display', label: 'Page chart display' },
      { id: 'chart-price', label: 'Page chart price' },
      { id: 'chart-data', label: 'Page chart data' },
      { id: 'chart-trading', label: 'Page chart trading' },
    ],
  },
  {
    group: 'Group social',
    items: [
      { id: 'social-privacy', label: 'Page social privacy' },
      { id: 'social-account', label: 'Page social account' },
    ],
  },
  { group: 'Group all', items: [{ id: 'reset', label: 'Page reset' }] },
];
const labelOf = (page: Page): PageLabel => PAGES.flatMap((group) => group.items).find((item) => item.id === page)!.label;

function SettingsDialog({
  page,
  setPage,
  onClose,
  record,
  owner,
  returnTo,
}: {
  page: Page;
  setPage: (p: Page) => void;
  onClose: () => void;
  record: DeskSettingsRecord;
  owner: string | null;
  returnTo: () => HTMLElement | null;
}) {
  const { t } = perpsSettingsCopy.useCopy();
  // The page Reset settings was opened from, where its Cancel goes back to.
  const [before, setBefore] = useState<Page>(page === 'reset' ? 'display' : page);
  const choose = (next: Page) => {
    if (next === 'reset' && page !== 'reset') setBefore(page);
    setPage(next);
  };
  return (
    <Dialog
      title={t('Dialog title')}
      closeLabel={t('Close')}
      moveHint={t('Move hint')}
      onClose={onClose}
      pressOutside
      returnTo={returnTo}
      data-testid="perps-settings"
    >
      <div className="lo-settings-body">
        <nav className="lo-settings-nav" aria-label={t('Pages')}>
          {PAGES.map((group) => (
            <div key={group.group} className="lo-nav-group">
              <p className="lo-nav-head">{t(group.group)}</p>
              {group.items.map((item) => (
                <Button
                  key={item.id}
                  tone="bare"
                  className={item.id === page ? 'lo-nav-btn is-active' : 'lo-nav-btn'}
                  aria-current={item.id === page ? 'page' : undefined}
                  data-testid={`perps-settings-tab-${item.id}`}
                  onClick={() => choose(item.id)}
                >
                  {t(item.label)}
                </Button>
              ))}
            </div>
          ))}
        </nav>
        <section className="lo-settings-content" aria-label={t(labelOf(page))}>
          {page === 'display' ? (
            <DisplayPage />
          ) : page === 'orders' ? (
            <OrdersPage record={record} />
          ) : page === 'daily-loss' ? (
            <DailyLossPage owner={owner} />
          ) : page === 'social-privacy' ? (
            <SocialPrivacyPage />
          ) : page === 'social-account' ? (
            <SocialAccountPage />
          ) : page === 'reset' ? (
            <ResetPage record={record} back={() => setPage(before)} />
          ) : (
            <ChartSettingsPage page={page} />
          )}
        </section>
      </div>
    </Dialog>
  );
}

/**
 * Daily loss limit: the venue account's own limit (J-derivatives-35), which warns or stops new opening orders once today's
 * realised loss reaches it and never holds an exit. svc-trade keeps it and judges every opening order against it; the
 * ticket and the Account panel carry its warning.
 */
function DailyLossPage({ owner }: { owner: string | null }) {
  const { t } = dailyLossCopy.useCopy();
  return (
    <div data-testid="perps-settings-daily-loss">
      {owner ? (
        <DailyLossRule owner={owner} />
      ) : (
        <p className="lo-disclosure" data-testid="daily-loss-connect">
          {t('connect')}
        </p>
      )}
      <p className="lo-disclosure">{t('explain')}</p>
    </div>
  );
}

/** Display: the theme (dark only in the beta), accessible colours, privacy mode, the desk's single keys and the sounds, all in the account's view record. */
function DisplayPage() {
  const { t } = perpsSettingsCopy.useCopy();
  const view = usePreferences();
  return (
    <div data-testid="perps-settings-display">
      <div className="lo-field">
        <div className="lo-section-title">{t('Theme')}</div>
        <OverlaySelect
          label={t('Theme')}
          value="dark"
          options={[{ value: 'dark', label: t('Theme dark') }]}
          title={t('Theme note')}
          testId="perps-settings-theme"
        />
      </div>
      <div className="lo-stack-gap" />
      <SwitchRow
        label={t('Accessible colours')}
        help={t('Accessible colours note')}
        checked={view.accessibleColours}
        onChange={(next) => savePreferences({ accessibleColours: next })}
        testId="perps-settings-accessible"
      />
      <SwitchRow
        label={t('Privacy mode')}
        help={t('Privacy mode note')}
        checked={view.hideBalances}
        onChange={(next) => savePreferences({ hideBalances: next })}
        testId="perps-settings-privacy"
      />
      <SwitchRow
        label={t('Single keys')}
        help={t('Single keys note')}
        checked={view.deskKeys}
        onChange={(next) => savePreferences({ deskKeys: next })}
        testId="perps-settings-desk-keys"
      />
      <div className="lo-stack-gap" />
      <div role="group" aria-label={t('Sounds')}>
        <div className="lo-section-title">{t('Sounds')}</div>
        <CheckRow
          standalone
          checked={view.soundLoading}
          onChange={(checked) => savePreferences({ soundLoading: checked })}
          testId="perps-settings-sound-loading"
        >
          {t('Sound loading')}
        </CheckRow>
        <CheckRow
          standalone
          checked={view.soundTrading}
          onChange={(checked) => savePreferences({ soundTrading: checked })}
          testId="perps-settings-sound-trading"
        >
          {t('Sound trading')}
        </CheckRow>
      </div>
      <ResetKey testId="perps-settings-display-reset" onClick={() => savePreferences(DISPLAY_DEFAULTS)}>
        {t('Reset')}
      </ResetKey>
    </div>
  );
}

/**
 * Reset settings, for the whole desk: what it puts back and what it keeps, then a confirm. Confirmed, the desk settings go back first
 * (`withDeskReset`: the order defaults, the chart's settings, each chart's indicators and comparisons, the favourite
 * intervals and the keys), then Display; a refused first write stops there, changes nothing and says why. Cancel changes
 * nothing. Either way the dialog goes back to the page Reset was opened from. Kept: the layouts (with each chart's
 * interval) and the drawings, the person's own work, and the daily loss limit, the venue account's own rule.
 */
function ResetPage({ record, back }: { record: DeskSettingsRecord; back: () => void }) {
  const { t } = perpsSettingsCopy.useCopy();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loading = record.record.status === 'loading';
  const confirm = async () => {
    setProblem(null);
    setBusy(true);
    const done = await record.change(withDeskReset);
    setBusy(false);
    if (done.ok) {
      savePreferences(DISPLAY_DEFAULTS);
      back();
    } else setProblem(t('Not saved', { code: done.code }));
  };
  return (
    <div data-testid="perps-settings-reset" role="group" aria-label={t('Reset title')}>
      <div className="lo-section-title">{t('Reset title')}</div>
      <p className="lo-disclosure">{t('Reset what')}</p>
      <p className="lo-disclosure">{t('Reset kept')}</p>
      {loading ? <p role="status">{t('Loading')}</p> : null}
      {problem ? (
        <p role="alert" className="lo-disclosure" data-testid="perps-settings-reset-problem">
          {problem}
        </p>
      ) : null}
      <div className="lo-reset-block">
        <div className="lo-divider" />
        <div className="lo-reset-row">
          <Button
            tone="bare"
            className="lo-reset"
            disabled={busy || loading}
            onClick={() => void confirm()}
            data-testid="perps-settings-reset-confirm"
          >
            {t('Reset confirm')}
          </Button>
          <Button tone="bare" className="lo-reset" onClick={back} data-testid="perps-settings-reset-cancel">
            {t('Reset cancel')}
          </Button>
        </div>
      </div>
    </div>
  );
}

const OPTION_TIF_WORDS = { GTC: 'Good till cancelled', IOC: 'Fill now or cancel', FOK: 'Fill all or cancel' } as const;
const NOT_CHOSEN = '';
/** Every market kind the venue trades, the desk's own first. */
const KINDS: readonly DeskMarketKind[] = [...DESK_MARKET_KINDS].sort((a, b) => Number(b === 'perpetual') - Number(a === 'perpetual'));

/**
 * Orders: one block per market kind the venue trades, each with its default time in force and amount type, then options
 * with theirs. The tickets on this desk, the spot desk's and the options room's start from them.
 * Signed out, they are kept on this device.
 */
function OrdersPage({ record }: { record: DeskSettingsRecord }) {
  const { t } = perpsSettingsCopy.useCopy();
  const tif = futuresVenueCopy.useCopy().t;
  const option = optionsCopy.useCopy().t;
  const [problem, setProblem] = useState<string | null>(null);
  const write = async (update: (value: DeskSettingsValue) => DeskSettingsValue) => {
    setProblem(null);
    const done = await record.change(update);
    if (!done.ok) setProblem(t('Not saved', { code: done.code }));
  };
  const { record: held } = record;
  if (held.status === 'loading') return <p role="status">{t('Loading')}</p>;
  if (held.status === 'failed')
    return (
      <div role="alert">
        <p>{t('Read failed')}</p>
        <Button size="sm" onClick={held.reload}>
          {t('Retry')}
        </Button>
      </div>
    );
  const value = keptSettings(held);
  const options = [
    { value: NOT_CHOSEN, label: t('Not chosen') },
    ...timeInForce.options.map((one) => ({ value: one, label: tif(`tif_${one}`) })),
  ];
  return (
    <div data-testid="perps-settings-orders">
      {KINDS.map((kind) => {
        const name = t(kind === 'perpetual' ? 'Kind perpetual' : 'Kind spot');
        return (
          <section key={kind} className="lo-order-section" aria-label={name} data-kind={kind}>
            <h3 className="lo-order-title">{name}</h3>
            <div className="lo-order-row">
              <div className="lo-order-label">{t('Time in force')}</div>
              <OverlaySelect
                label={`${t('Time in force')}, ${name}`}
                value={value.orders?.[kind]?.timeInForce ?? NOT_CHOSEN}
                options={options}
                testId={`perps-settings-tif-${kind}`}
                onChange={(next) =>
                  void write((v) =>
                    withOrderDefault(v, kind, { timeInForce: next === NOT_CHOSEN ? undefined : (next as VenueTimeInForce) }),
                  )
                }
              />
            </div>
            <div className="lo-order-row">
              <div className="lo-order-label">{t('Amount type')}</div>
              <OverlaySelect
                label={`${t('Amount type')}, ${name}`}
                value={value.orders?.[kind]?.sizeUnit === 'quote' ? 'quote' : 'base'}
                options={[
                  { value: 'base', label: t('Unit base') },
                  { value: 'quote', label: t('Unit quote') },
                ]}
                testId={`perps-settings-unit-${kind}`}
                onChange={(next) => void write((v) => withOrderDefault(v, kind, { sizeUnit: next === 'quote' ? 'quote' : 'base' }))}
              />
            </div>
          </section>
        );
      })}
      <section className="lo-order-section" aria-label={t('Kind option')} data-kind="option">
        <h3 className="lo-order-title">{t('Kind option')}</h3>
        <div className="lo-order-row">
          <div className="lo-order-label">{t('Time in force')}</div>
          <OverlaySelect
            label={`${t('Time in force')}, ${t('Kind option')}`}
            value={value.orders?.option?.timeInForce ?? 'GTC'}
            options={OPTION_TIMES_IN_FORCE.map((one) => ({ value: one, label: option(OPTION_TIF_WORDS[one]) }))}
            testId="perps-settings-tif-option"
            onChange={(next) => void write((v) => withOrderDefault(v, 'option', { timeInForce: next as OptionTimeInForce }))}
          />
        </div>
      </section>
      <p className="lo-disclosure">{t('Orders note')}</p>
      {held.status === 'signed-out' ? (
        <p className="lo-disclosure" data-testid="perps-settings-orders-signed-out">
          {t('Signed out')}
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="lo-disclosure" data-testid="perps-settings-orders-problem">
          {problem}
        </p>
      ) : null}
      <ResetKey testId="perps-settings-orders-reset" onClick={() => void write(withoutOrderDefaults)}>
        {t('Reset')}
      </ResetKey>
    </div>
  );
}
