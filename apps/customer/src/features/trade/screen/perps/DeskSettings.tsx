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
import { DeskTips } from './overlay-tips';
import { boundKey, keyParts, useBoundKeys, type KeyMarket } from './desk-keys';
import { useSettingsKey, useShortcutsKey } from './trading-keys';
import { DeskIcon } from './desk-icons';
import { askedToOpen } from './popover';
import { useDeskPlace } from './places';
import { ConnectDevice } from '../../../account';
import { MODIFIERS } from './modifier-keys';
import type { DeskKeyMarket, Page } from './DeskSettingsDialog';
import './desk-settings.css';

const SettingsDialog = lazyPart(() => import('./DeskSettingsDialog'));
const ShortcutsDialog = lazyPart(() => import('./DeskShortcuts').then((m) => ({ default: m.ShortcutsDialog })));

export const preloadSettingsDialogs = () => Promise.all([SettingsDialog.preload(), ShortcutsDialog.preload()]);

const SETTINGS_MENU_LOOK = { list: 'lt-menu lo-settings-menu', item: 'lt-menu-item', knob: 'lo-switch-knob' };

export function DeskSettingsKey({
  container,
  owner = null,
  keyMarket,
  keyMarketKind,
  folded,
}: {
  container?: React.RefObject<HTMLElement | null>;
  owner?: string | null;
  keyMarket: KeyMarket;
  keyMarketKind?: DeskKeyMarket['kind'];
  folded?: { close: () => void; key: () => HTMLElement | null };
}) {
  const record = useDeskSettingsRecord();
  const { t } = perpsSettingsCopy.useCopy();
  const { hideBalances, deskKeys } = usePreferences();
  const settingsKey = boundKey(useBoundKeys(), 'settings');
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
  const inLayer = (dialog: ReactNode) => {
    const held = <Suspense fallback={null}>{dialog}</Suspense>;
    return container?.current ? createPortal(held, container.current) : held;
  };
  return (
    <>
      <DeskTips />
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
            hint: deskKeys && settingsKey ? keyParts(settingsKey, MODIFIERS.alt).join(' ') : undefined,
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
        ? inLayer(
            <SettingsDialog
              page={open}
              setPage={setOpen}
              onClose={close}
              record={record}
              owner={owner}
              market={keyMarketKind ? { kind: keyMarketKind, symbol: keyMarket.symbol } : null}
              returnTo={keyBack}
            />,
          )
        : null}
      {pairing ? inLayer(<ConnectDevice onClose={() => setPairing(false)} returnTo={keyBack} />) : null}
      {shortcuts ? inLayer(<ShortcutsDialog keyMarket={keyMarket} onClose={() => setShortcuts(false)} returnTo={keyBack} />) : null}
    </>
  );
}
