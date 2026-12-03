import { useState } from 'react';
import { CircleHelp, EyeOff, Keyboard, Settings } from 'lucide-react';
import { Button, Checkbox, Menu, Switch } from '@intafaced/ui/lit';
import { Dialog, SelectField } from '@intafaced/ui/lit/templates';
import { DESK_MARKET_KINDS, type DeskMarketKind } from '@intafaced/contracts/desk-settings-preferences';
import { timeInForce, type VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import { navigate } from '../../../app/location';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { futuresVenueCopy } from '../futures/venue-copy';
import {
  useDeskSettingsRecord,
  withOrderDefault,
  withoutOrderDefaults,
  type DeskSettingsRecord,
  type DeskSettingsValue,
} from './desk-settings';
import { perpsSettingsCopy } from './settings-copy';
import { ChartSettingsPage, type ChartPage } from './DeskChartSettings';
import { ShortcutsDialog } from './DeskShortcuts';
import { useSettingsKey } from './trading-keys';
import './desk-settings.css';

type Page = 'display' | 'orders' | ChartPage;

/**
 * The top bar's settings key: a small menu (Settings, Privacy mode, Keyboard shortcuts, Help) and the settings dialog
 * it opens, a list of pages at the start and the chosen page beside it, and the keyboard shortcuts. Display and privacy
 * live in the account's view record (`ui.view`, kept in step by AccountViewSync); the order defaults and the chart's
 * settings in its desk settings (`trade.desk.settings`).
 */
/** `container`: the desk's own layer, so the menu keeps the desk's palette. */
export function DeskSettingsKey({ container }: { container?: React.RefObject<HTMLElement | null> }) {
  const record = useDeskSettingsRecord();
  const { t } = perpsSettingsCopy.useCopy();
  const { hideBalances } = usePreferences();
  const [open, setOpen] = useState<Page | null>(null);
  const [shortcuts, setShortcuts] = useState(false);
  useSettingsKey(() => setOpen('display'));
  return (
    <>
      <Menu
        label={<Settings aria-hidden="true" />}
        triggerLabel={t('Settings key')}
        tone="quiet"
        size="sm"
        container={container}
        testId="perps-settings-key"
        items={[
          {
            key: 'settings',
            icon: <Settings />,
            label: t('Menu settings'),
            onSelect: () => setOpen('display'),
            testId: 'perps-menu-settings',
          },
          {
            key: 'privacy',
            icon: <EyeOff />,
            label: t('Menu privacy'),
            checked: hideBalances,
            onSelect: (next) => savePreferences({ hideBalances: next ?? !hideBalances }),
            testId: 'perps-menu-privacy',
          },
          {
            key: 'shortcuts',
            icon: <Keyboard />,
            label: t('Menu shortcuts'),
            onSelect: () => setShortcuts(true),
            testId: 'perps-menu-shortcuts',
          },
          { key: 'help', icon: <CircleHelp />, label: t('Menu help'), onSelect: () => navigate('/support'), testId: 'perps-menu-help' },
        ]}
      />
      {open ? <SettingsDialog page={open} setPage={setOpen} onClose={() => setOpen(null)} record={record} /> : null}
      {shortcuts ? <ShortcutsDialog onClose={() => setShortcuts(false)} /> : null}
    </>
  );
}

type PageLabel = 'Page display' | 'Page orders' | 'Page chart display' | 'Page chart price' | 'Page chart data' | 'Page chart trading';
const PAGES: readonly { group: 'Group app' | 'Group chart'; items: readonly { id: Page; label: PageLabel }[] }[] = [
  {
    group: 'Group app',
    items: [
      { id: 'display', label: 'Page display' },
      { id: 'orders', label: 'Page orders' },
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
];
const labelOf = (page: Page): PageLabel => PAGES.flatMap((group) => group.items).find((item) => item.id === page)!.label;

function SettingsDialog({
  page,
  setPage,
  onClose,
  record,
}: {
  page: Page;
  setPage: (p: Page) => void;
  onClose: () => void;
  record: DeskSettingsRecord;
}) {
  const { t } = perpsSettingsCopy.useCopy();
  return (
    <Dialog title={t('Dialog title')} closeLabel={t('Close')} onClose={onClose} data-testid="perps-settings">
      <div className="pds-body">
        <nav className="pds-nav" aria-label={t('Pages')}>
          {PAGES.map((group) => (
            <div key={group.group} className="pds-nav-group">
              <p className="pds-nav-head">{t(group.group)}</p>
              {group.items.map((item) => (
                <Button
                  key={item.id}
                  tone="quiet"
                  size="sm"
                  aria-current={item.id === page ? 'page' : undefined}
                  data-testid={`perps-settings-tab-${item.id}`}
                  onClick={() => setPage(item.id)}
                >
                  {t(item.label)}
                </Button>
              ))}
            </div>
          ))}
        </nav>
        <section className="pds-content" aria-label={t(labelOf(page))}>
          {page === 'display' ? <DisplayPage /> : page === 'orders' ? <OrdersPage record={record} /> : <ChartSettingsPage page={page} />}
        </section>
      </div>
    </Dialog>
  );
}

/** Display: the theme (dark only in the beta), accessible colours, the sounds and privacy mode, all in the account's view record. */
function DisplayPage() {
  const { t } = perpsSettingsCopy.useCopy();
  const view = usePreferences();
  return (
    <div className="pds-page" data-testid="perps-settings-display">
      <SelectField
        label={t('Theme')}
        value="dark"
        onChange={() => undefined}
        options={[{ value: 'dark', label: t('Theme dark') }]}
        disabled
        hint={t('Theme note')}
      />
      <Row label={t('Accessible colours')} note={t('Accessible colours note')}>
        <Switch
          label={t('Accessible colours')}
          checked={view.accessibleColours}
          onChange={(next) => savePreferences({ accessibleColours: next })}
          data-testid="perps-settings-accessible"
        />
      </Row>
      <Row label={t('Privacy mode')} note={t('Privacy mode note')}>
        <Switch
          label={t('Privacy mode')}
          checked={view.hideBalances}
          onChange={(next) => savePreferences({ hideBalances: next })}
          data-testid="perps-settings-privacy"
        />
      </Row>
      <fieldset className="pds-group">
        <legend className="pds-title">{t('Sounds')}</legend>
        <Checkbox
          checked={view.soundLoading}
          onCheckedChange={(checked) => savePreferences({ soundLoading: checked })}
          data-testid="perps-settings-sound-loading"
        >
          {t('Sound loading')}
        </Checkbox>
        <Checkbox
          checked={view.soundTrading}
          onCheckedChange={(checked) => savePreferences({ soundTrading: checked })}
          data-testid="perps-settings-sound-trading"
        >
          {t('Sound trading')}
        </Checkbox>
        <p className="lt-note">{t('Sounds note')}</p>
      </fieldset>
      <div className="pds-reset">
        <Button
          size="sm"
          data-testid="perps-settings-display-reset"
          onClick={() => savePreferences({ accessibleColours: false, hideBalances: false, soundLoading: false, soundTrading: false })}
        >
          {t('Reset')}
        </Button>
      </div>
    </div>
  );
}

function Row({ label, note, children }: { label: string; note: string; children: React.ReactNode }) {
  return (
    <div className="pds-row">
      <div className="pds-row-words">
        <span className="pds-row-label">{label}</span>
        <span className="lt-note">{note}</span>
      </div>
      {children}
    </div>
  );
}

const NOT_CHOSEN = '';
/** Every market kind the venue trades, the desk's own first. */
const KINDS: readonly DeskMarketKind[] = [...DESK_MARKET_KINDS].sort((a, b) => Number(b === 'perpetual') - Number(a === 'perpetual'));

/**
 * Orders: one block per market kind the venue trades, each with its default time in force and amount type. The
 * perpetual ticket on this desk reads them; spot is placed on the spot desk, so its row is shown and parked.
 */
function OrdersPage({ record }: { record: DeskSettingsRecord }) {
  const { t } = perpsSettingsCopy.useCopy();
  const tif = futuresVenueCopy.useCopy().t;
  const [problem, setProblem] = useState<string | null>(null);
  const write = async (update: (value: DeskSettingsValue) => DeskSettingsValue) => {
    setProblem(null);
    const done = await record.change(update);
    if (!done.ok) setProblem(t('Not saved', { code: done.code }));
  };
  const { record: held } = record;
  if (held.status === 'signed-out') return <p data-testid="perps-settings-orders-signed-out">{t('Signed out')}</p>;
  if (held.status === 'loading') return <p role="status">{t('Loading')}</p>;
  if (held.status === 'failed')
    return (
      <div role="alert" className="lt-stack-tight">
        <p>{t('Read failed')}</p>
        <Button size="sm" onClick={held.reload}>
          {t('Retry')}
        </Button>
      </div>
    );
  const value = held.value;
  const options = [
    { value: NOT_CHOSEN, label: t('Not chosen') },
    ...timeInForce.options.map((one) => ({ value: one, label: tif(`tif_${one}`) })),
  ];
  return (
    <div className="pds-page" data-testid="perps-settings-orders">
      {KINDS.map((kind) => {
        const parked = kind === 'spot';
        return (
          <section key={kind} className="pds-order" aria-label={t(kind === 'perpetual' ? 'Kind perpetual' : 'Kind spot')} data-kind={kind}>
            <h3 className="pds-title">{t(kind === 'perpetual' ? 'Kind perpetual' : 'Kind spot')}</h3>
            <SelectField
              label={t('Time in force')}
              value={value.orders?.[kind]?.timeInForce ?? NOT_CHOSEN}
              options={options}
              disabled={parked}
              data-testid={`perps-settings-tif-${kind}`}
              onChange={(next) =>
                void write((v) => withOrderDefault(v, kind, { timeInForce: next === NOT_CHOSEN ? undefined : (next as VenueTimeInForce) }))
              }
            />
            <SelectField
              label={t('Amount type')}
              value="base"
              options={[{ value: 'base', label: t('Unit base') }]}
              disabled
              onChange={() => undefined}
              data-testid={`perps-settings-unit-${kind}`}
            />
            {parked ? <p className="lt-note">{t('Spot parked')}</p> : null}
          </section>
        );
      })}
      <p className="lt-note">{t('Orders note')}</p>
      {problem ? (
        <p role="alert" className="lt-note" data-testid="perps-settings-orders-problem">
          {problem}
        </p>
      ) : null}
      <div className="pds-reset">
        <Button size="sm" data-testid="perps-settings-orders-reset" onClick={() => void write(withoutOrderDefaults)}>
          {t('Reset')}
        </Button>
      </div>
    </div>
  );
}
