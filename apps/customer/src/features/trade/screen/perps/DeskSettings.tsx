import { Suspense, useCallback, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useWhenSet } from '../../../../shared/outside';
import { lazyPart } from '../../../../shared/lazy-room';
import { Menu } from '@intafaced/ui/lit';
import { navigate } from '../../../../app/location';
import { savePreferences, usePreferences } from '../../../../shared/preferences';
import { useDeskSettingsRecord } from './desk-settings';
import { perpsSettingsCopy } from './settings-copy';
import { OverlayIcon } from './overlay-parts';
import { useSettingsKey, useShortcutsKey } from './trading-keys';
import { DeskIcon } from './desk-icons';
import { askedToOpen } from './popover';
import { useDeskPlace } from './places';
import { ConnectDevice } from '../../../account';
import { MODIFIERS } from './modifier-keys';
import type { Page } from './DeskSettingsDialog';
import './desk-settings.css';

/** The settings dialog and the shortcuts sheet load the first time either is opened: the desk opens without them. */
const SettingsDialog = lazyPart(() => import('./DeskSettingsDialog'));
const ShortcutsDialog = lazyPart(() => import('./DeskShortcuts').then((m) => ({ default: m.ShortcutsDialog })));

/** Loads both ahead of a press (a test that opens them as a browser does once they arrived). */
export const preloadSettingsDialogs = () => Promise.all([SettingsDialog.preload(), ShortcutsDialog.preload()]);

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
  const inLayer = (dialog: ReactNode) => {
    const held = <Suspense fallback={null}>{dialog}</Suspense>;
    return container?.current ? createPortal(held, container.current) : held;
  };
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
