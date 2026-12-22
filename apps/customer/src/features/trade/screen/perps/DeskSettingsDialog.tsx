import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { useAppProduct } from '@intafaced/ui/product';
import {
  DESK_MARKET_KINDS,
  OPTION_TIMES_IN_FORCE,
  type DeskMarketKind,
  type OptionTimeInForce,
} from '@intafaced/contracts/desk-settings-preferences';
import { timeInForce, type VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import { savePreferences, usePreferences } from '../../../../shared/preferences';
import { optionsCopy } from '../options/copy';
import { futuresVenueCopy } from '../futures/venue-copy';
import {
  DISPLAY_DEFAULTS,
  holdsToClose,
  keptSettings,
  notSavedKey,
  withHoldToClose,
  withOrderDefault,
  withoutOrderDefaults,
  type DeskSettingsRecord,
  type DeskSettingsValue,
} from './desk-settings';
import { perpsSettingsCopy } from './settings-copy';
import { ChartSettingsPage, type ChartPage } from './DeskChartSettings';
import { withDeskReset } from './desk-reset';
import { TicketDefaultRows } from './TicketDefaultRows';
import { ticketDefaultsCopy } from './ticket-defaults-copy';
import { WITHOUT_TICKET_DEFAULTS, useTicketDefaultsRecord } from './ticket-defaults';
import { CheckRow, OverlaySelect, ResetKey, SwitchRow, useSwitchNote } from './overlay-parts';
import { DailyLossRule } from '../../risk/DailyLossParts';
import { LossCooldownRule } from '../../risk/CooldownParts';
import { TradeLimitRule } from '../../risk/TradeLimitParts';
import { dailyLossCopy } from '../../risk/daily-loss-copy';
import { SocialAccountPage, SocialPrivacyPage } from './DeskSocial';

export interface DeskKeyMarket {
  readonly kind: DeskMarketKind;
  readonly symbol: string;
}

export type Page = 'display' | 'orders' | 'daily-loss' | ChartPage | 'social-privacy' | 'social-account' | 'reset';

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

export default function SettingsDialog({
  page,
  setPage,
  onClose,
  record,
  owner,
  market,
  returnTo,
}: {
  page: Page;
  setPage: (p: Page) => void;
  onClose: () => void;
  record: DeskSettingsRecord;
  owner: string | null;
  market: DeskKeyMarket | null;
  returnTo: () => HTMLElement | null;
}) {
  const { t } = perpsSettingsCopy.useCopy();
  const wide = useAppProduct() === 'desktop';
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
                  data-autofocus={(wide && item.id === page) || undefined}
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
            <OrdersPage record={record} market={market} />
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

function DailyLossPage({ owner }: { owner: string | null }) {
  const { t } = dailyLossCopy.useCopy();
  return (
    <div data-testid="perps-settings-daily-loss">
      {owner ? (
        <>
          <DailyLossRule owner={owner} />
          <LossCooldownRule owner={owner} />
          <TradeLimitRule owner={owner} />
        </>
      ) : (
        <p className="lo-disclosure" data-testid="daily-loss-connect">
          {t('connect')}
        </p>
      )}
      <p className="lo-disclosure">{t('explain')}</p>
    </div>
  );
}

function DisplayPage() {
  const { t } = perpsSettingsCopy.useCopy();
  const view = usePreferences();
  const phone = useAppProduct() === 'phone';
  const said = useSwitchNote();
  return (
    <div data-testid="perps-settings-display">
      {phone ? (
        <>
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
        </>
      ) : null}
      <SwitchRow
        label={t('Accessible colours')}
        {...said(t(phone ? 'Accessible colours note' : 'Accessible colours note desk'))}
        checked={view.accessibleColours}
        onChange={(next) => savePreferences({ accessibleColours: next })}
        testId="perps-settings-accessible"
      />
      <SwitchRow
        label={t('Privacy mode')}
        {...said(t('Privacy mode note'))}
        checked={view.hideBalances}
        onChange={(next) => savePreferences({ hideBalances: next })}
        testId="perps-settings-privacy"
      />
      <SwitchRow
        label={t('Single keys')}
        {...said(t('Single keys note'))}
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

function ResetPage({ record, back }: { record: DeskSettingsRecord; back: () => void }) {
  const { t } = perpsSettingsCopy.useCopy();
  const tickets = useTicketDefaultsRecord();
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const loading = record.record.status === 'loading';
  const confirm = async () => {
    setProblem(null);
    setBusy(true);
    const cleared = tickets && 'value' in tickets.record ? await tickets.change(WITHOUT_TICKET_DEFAULTS) : { ok: true as const };
    const done = cleared.ok ? await record.change((value) => withDeskReset(value, record.chartDefaults)) : cleared;
    setBusy(false);
    if (done.ok) {
      savePreferences(DISPLAY_DEFAULTS);
      back();
    } else setProblem(t(notSavedKey(done.code)));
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
const KINDS: readonly DeskMarketKind[] = [...DESK_MARKET_KINDS].sort((a, b) => Number(b === 'perpetual') - Number(a === 'perpetual'));

function OrdersPage({ record, market }: { record: DeskSettingsRecord; market: DeskKeyMarket | null }) {
  const { t } = perpsSettingsCopy.useCopy();
  const ticketWords = ticketDefaultsCopy.useCopy().t;
  const desktop = useAppProduct() === 'desktop';
  const kept = useTicketDefaultsRecord();
  const tickets = desktop ? kept : null;
  const [undone, setUndone] = useState(0);
  const tif = futuresVenueCopy.useCopy().t;
  const option = optionsCopy.useCopy().t;
  const [problem, setProblem] = useState<string | null>(null);
  const write = async (update: (value: DeskSettingsValue) => DeskSettingsValue) => {
    setProblem(null);
    const done = await record.change(update);
    if (!done.ok) setProblem(t(notSavedKey(done.code)));
  };
  const writeTickets = async (update: Parameters<NonNullable<typeof tickets>['change']>[0]) => {
    if (!tickets) return;
    setProblem(null);
    const done = await tickets.change(update);
    if (!done.ok) setProblem(t(notSavedKey(done.code)));
  };
  const reset = async () => {
    await write(withoutOrderDefaults);
    if (tickets && 'value' in tickets.record) await writeTickets(WITHOUT_TICKET_DEFAULTS);
    setUndone((times) => times + 1);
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
      {desktop ? (
        <SwitchRow
          label={t('Hold to close')}
          why={t('Hold to close note')}
          checked={holdsToClose(held) === true}
          onChange={(next) => void write((v) => withHoldToClose(v, next))}
          testId="perps-settings-hold-to-close"
        />
      ) : null}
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
            {tickets ? (
              <TicketDefaultRows
                kind={kind}
                name={name}
                shown={market?.kind === kind ? market.symbol : null}
                tickets={tickets}
                write={writeTickets}
                undone={undone}
              />
            ) : null}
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
      {tickets ? <p className="lo-disclosure">{ticketWords('Note')}</p> : null}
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
      <ResetKey testId="perps-settings-orders-reset" onClick={() => void reset()}>
        {t('Reset')}
      </ResetKey>
    </div>
  );
}
