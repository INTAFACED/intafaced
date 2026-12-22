import { copy, t as copyText, Text } from './copy';
import { useMemo, useState } from 'react';
import {
  Banner,
  Col,
  Grid,
  Icon,
  Key,
  OptRow,
  PageHead,
  Panel,
  PickRow,
  Row,
  Rows,
  Seg,
  SwitchRow,
  useAppProduct,
} from '@intafaced/ui/app';
import { ViewDesk, type Choice } from './desk/ViewDesk';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-account.css';
import { UI_DISPLAY_CURRENCIES, type UiDisplayCurrency } from '@intafaced/contracts/ui-view-preferences';
import {
  usePreferences,
  savePreferences,
  useResolvedTheme,
  type Preferences,
  type PreferencePersistence,
  currentPreferences,
  currentPreferenceObservation,
  usePreferenceObservation,
} from '../../shared/preferences';
import { useVenueMode } from '../trade';
import { SettingsWays } from '../notifications';
import { QuickSizesSheet } from './QuickSizesSheet';
import { tradingSettingsCopy } from './trading-settings-copy';
import { useAccountViewStatus } from './ViewSync';
import { deviceTimeZone } from '../../shared/time';
import { zoneLabel } from './zone-label';
import { customerCopyCoverage, useCopyRevision } from '../../shared/i18n';
import { canonicalUiLocale, uiLocales, uiLocaleDescriptor, uiDirection } from '../../shared/locale';

const DEFAULTS: Partial<Preferences> = {
  theme: 'dark',
  language: 'en',
  hideBalances: false,
  displayCurrency: 'USD',
  phoneChart: 'top',
  upColor: 'green',
  timeZone: 'device',
  dailyStart: 'nativeUTC',
  dailyZone: 'America/New_York',
  showOrders: true,
  showFills: false,
  confirmSend: true,
  confirmCancel: true,
  resetSizeOnSubmit: true,
  quickSizes: [],
  favoritesView: 'list',
};

function DeskSettingsLink() {
  const { t } = tradingSettingsCopy.useCopy();
  const venue = useVenueMode();
  if (venue.mode !== 'on') return null;
  return (
    <div className="app-pfoot" data-testid="view-desk-settings-foot">
      <a className="app-link" href="/trade/futures?open=settings" data-testid="view-desk-settings">
        {t('deskSettings')}
      </a>
    </div>
  );
}

function deviceZone(): string {
  try {
    return zoneLabel(deviceTimeZone());
  } catch {
    return 'UTC';
  }
}

export function View() {
  const preferences = usePreferences();
  const product = useAppProduct();
  const accountStatus = useAccountViewStatus();
  const observation = usePreferenceObservation();
  const scheme = useResolvedTheme(preferences.theme);
  const [sendStaysOn, setSendStaysOn] = useState(false);
  const [quick, setQuick] = useState(() => typeof location !== 'undefined' && location.hash === '#quick');
  const [saved, setSaved] = useState<{
    persistence: PreferencePersistence;
    snapshot: Preferences;
    observation: number;
    language: boolean;
  } | null>(null);
  const currentSave = saved?.snapshot === preferences && saved.observation === observation ? saved : null;
  const current = copy.forLocale(preferences.language);
  const descriptor = uiLocaleDescriptor(preferences.language);
  const offeredLocales = useMemo(
    () =>
      uiLocales.filter(
        (language) =>
          language.code === 'en' ||
          language.code === preferences.language ||
          customerCopyCoverage(language.code).some((row) => row.translated > 0),
      ),
    [preferences.language],
  );
  useCopyRevision();
  const rows = customerCopyCoverage(preferences.language);
  const hasWritten = rows.some((row) => row.translated > 0);
  const hasFallback = rows.some((row) => row.missing.length > 0);
  function save(patch: Partial<Preferences>) {
    const persistence = savePreferences(patch);
    setSaved({
      persistence,
      snapshot: currentPreferences(),
      observation: currentPreferenceObservation(),
      language: Object.keys(patch).length === 1 && patch.language !== undefined,
    });
  }
  const acknowledgement =
    currentSave?.persistence === 'device' ? (
      <Text k="view.preferences.saved.on.this.device" />
    ) : currentSave?.persistence === 'visit' ? (
      <Text k="view.language.visit.only" />
    ) : null;
  const langOf = (key: Parameters<typeof current.languageFor>[0]) => current.languageFor(key);
  const zones = [
    { value: 'device', label: copyText('view.zone.device'), lang: langOf('view.zone.device') },
    { value: 'UTC', label: 'UTC' },
    { value: 'UTC+8', label: 'UTC+8' },
  ];
  const colours = [
    { value: 'green', label: copyText('view.green.up.red.down'), lang: langOf('view.green.up.red.down') },
    { value: 'red', label: copyText('view.red.up.green.down'), lang: langOf('view.red.up.green.down') },
  ];
  const tradingCopy = tradingSettingsCopy.useCopy();
  const displayPanel = (
    <Panel surface="ledger" title={copyText('view.display')} id="view-display">
      <Rows>
        <PickRow
          icon="money"
          name={copyText('view.display.currency')}
          sub={copyText('view.display.currency.sub')}
          value={preferences.displayCurrency}
          chosen={preferences.displayCurrency}
          options={UI_DISPLAY_CURRENCIES.map((code) => ({ value: code, label: code }))}
          onChoose={(value) => save({ displayCurrency: value as UiDisplayCurrency })}
        />
        <PickRow
          icon="clock"
          name={copyText('view.time.zone')}
          sub={preferences.timeZone === 'device' ? deviceZone() : preferences.timeZone}
          value={zones.find((zone) => zone.value === preferences.timeZone)?.label}
          chosen={preferences.timeZone}
          options={zones}
          onChoose={(value) => save({ timeZone: value as 'UTC' | 'UTC+8' | 'device' })}
        />
      </Rows>
    </Panel>
  );
  const appearancePanel = (
    <Panel surface="ledger" title={copyText('view.appearance')}>
      <OptRow name={copyText('view.theme')}>
        <Seg
          pressed
          label={copyText('view.theme')}
          options={[
            { id: 'dark', label: copyText('view.dark') },
            { id: 'light', label: copyText('view.light'), disabled: true },
            { id: 'system', label: copyText('view.match.device'), disabled: true },
          ]}
          chosen={scheme}
          onChoose={() => undefined}
        />
      </OptRow>
      <Rows>
        <PickRow
          icon="lang"
          name={copyText('view.language')}
          sub={
            !hasWritten ? (
              <Text k="view.language.fallback" params={{ language: descriptor.englishName }} />
            ) : hasFallback ? (
              <Text k="view.language.partial" params={{ language: descriptor.englishName }} />
            ) : (
              <Text k="view.published.translations.are.used.where.available.new" />
            )
          }
          value={<span lang={preferences.language}>{descriptor.nativeName}</span>}
          chosen={preferences.language}
          options={offeredLocales.map((language) => ({ value: language.code, label: language.nativeName, lang: language.code }))}
          onChoose={(value) => {
            const language = canonicalUiLocale(value);
            if (language) save({ language });
          }}
        />
      </Rows>
      {currentSave?.language && (
        <p role="status" className="app-pline">
          {acknowledgement}
        </p>
      )}
    </Panel>
  );
  const moneyPanel = (
    <Panel surface="ledger" title={copyText('view.money')}>
      <Rows>
        <SwitchRow
          icon="eyeoff"
          name={copyText('view.hide.balance.values')}
          sub={copyText('view.hide.balance.sub')}
          checked={preferences.hideBalances}
          onChange={(value) => save({ hideBalances: value })}
        />
      </Rows>
    </Panel>
  );
  const tradingPanel = (
    <Panel surface="ledger" title={copyText('view.charts.and.trading')} id="view-trading">
      <Rows>
        <PickRow
          icon="chart"
          name={copyText('view.up.and.down.colors')}
          sub={colours.find((colour) => colour.value === preferences.upColor)?.label}
          chosen={preferences.upColor}
          options={colours}
          onChoose={(value) => save({ upColor: value as 'green' | 'red' })}
        />
      </Rows>
      <OptRow name={copyText('view.chart.on.phone')}>
        <Seg
          pressed
          label={copyText('view.chart.on.phone')}
          options={[
            { id: 'top', label: copyText('view.top') },
            { id: 'bottom', label: copyText('view.bottom') },
            { id: 'hidden', label: copyText('view.hidden') },
          ]}
          chosen={preferences.phoneChart}
          onChoose={(phoneChart) => save({ phoneChart })}
        />
      </OptRow>
      <Rows>
        <li>
          <Row
            lead={<Icon name="trade" small />}
            name={tradingCopy.t('quickSizes')}
            sub={
              <span className="app-num">
                {preferences.quickSizes.length ? preferences.quickSizes.join(' · ') : copyText('view.quick.sizes.none')}
              </span>
            }
            chevron
            onPress={() => setQuick(true)}
            testId="view-quick-sizes-row"
          />
        </li>
        <SwitchRow
          name={copyText('view.show.working.orders')}
          checked={preferences.showOrders}
          onChange={(showOrders) => save({ showOrders })}
        />
        <SwitchRow name={copyText('view.show.old.fills')} checked={preferences.showFills} onChange={(showFills) => save({ showFills })} />
        <SwitchRow name={copyText('view.confirm.before.send')} checked onChange={() => setSendStaysOn(true)} />
        <SwitchRow
          name={copyText('view.confirm.before.cancel')}
          checked={preferences.confirmCancel}
          onChange={(confirmCancel) => save({ confirmCancel })}
        />
      </Rows>
      {sendStaysOn && (
        <p role="status" className="app-pline" data-testid="view-confirm-send-stays">
          {tradingCopy.t('summaryLocked')}
        </p>
      )}
    </Panel>
  );
  const restoreKey = (
    <div className="app-restore">
      <Key variant="quiet" onClick={() => save(DEFAULTS)}>
        <Icon name="refresh" small />
        {copyText('view.restore.defaults')}
      </Key>
    </div>
  );
  const savedNote = (
    <p role="status" className="app-pline">
      {!currentSave?.language && acknowledgement}
    </p>
  );
  const notSavedBanner = accountStatus === 'not-saved' && (
    <div className="app-c12" data-view-sync="not-saved">
      <Banner icon="refresh" title={copyText('view.account.sync.not.saved')} words={copyText('view.account.sync.not.saved.words')} />
    </div>
  );
  const chartWords = { top: copyText('view.top'), bottom: copyText('view.bottom'), hidden: copyText('view.hidden') };
  const choices: Choice[] = [
    {
      key: 'currency',
      label: copyText('view.display.currency'),
      now: preferences.displayCurrency,
      was: DEFAULTS.displayCurrency ?? preferences.displayCurrency,
    },
    {
      key: 'zone',
      label: copyText('view.time.zone'),
      now: zones.find((zone) => zone.value === preferences.timeZone)?.label ?? preferences.timeZone,
      was: zones.find((zone) => zone.value === DEFAULTS.timeZone)?.label ?? preferences.timeZone,
    },
    {
      key: 'language',
      label: copyText('view.language'),
      now: descriptor.nativeName,
      was: uiLocaleDescriptor(DEFAULTS.language ?? preferences.language).nativeName,
    },
    { key: 'hide', label: copyText('view.hide.balance.values'), now: preferences.hideBalances, was: DEFAULTS.hideBalances ?? false },
    {
      key: 'up',
      label: copyText('view.up.and.down.colors'),
      now: colours.find((colour) => colour.value === preferences.upColor)?.label ?? preferences.upColor,
      was: colours.find((colour) => colour.value === DEFAULTS.upColor)?.label ?? preferences.upColor,
    },
    {
      key: 'phone',
      label: copyText('view.chart.on.phone'),
      now: chartWords[preferences.phoneChart],
      was: chartWords[DEFAULTS.phoneChart ?? preferences.phoneChart],
    },
    {
      key: 'sizes',
      label: tradingCopy.t('quickSizes'),
      now: preferences.quickSizes.length ? preferences.quickSizes.join(' · ') : copyText('view.quick.sizes.none'),
      was: copyText('view.quick.sizes.none'),
    },
    { key: 'orders', label: copyText('view.show.working.orders'), now: preferences.showOrders, was: DEFAULTS.showOrders ?? true },
    { key: 'fills', label: copyText('view.show.old.fills'), now: preferences.showFills, was: DEFAULTS.showFills ?? false },
    { key: 'send', label: copyText('view.confirm.before.send'), now: true, was: true },
    { key: 'cancel', label: copyText('view.confirm.before.cancel'), now: preferences.confirmCancel, was: DEFAULTS.confirmCancel ?? true },
  ];
  const quickSheet = quick && <QuickSizesSheet onClose={() => setQuick(false)} foot={<DeskSettingsLink />} />;
  if (product === 'desktop')
    return (
      <div lang={current.renderedLocale} dir={uiDirection(current.renderedLocale)}>
        <div data-room="settings" data-system="app" className="app-shell app-scope">
          <ViewDesk
            title={copyText('view.view')}
            words={copyText('view.choose.how.the.product.feels.on.this')}
            saved={accountStatus === 'synced' ? copyText('view.saved.to.account') : undefined}
            tools={restoreKey}
            kept={accountStatus === 'synced' ? 'account' : accountStatus === 'not-saved' ? 'not-saved' : 'device'}
            coverage={{
              language: descriptor.englishName,
              english: preferences.language === 'en',
              written: rows.reduce((sum, row) => sum + row.translated, 0),
              total: rows.reduce((sum, row) => sum + row.total, 0),
            }}
            general={
              <>
                {notSavedBanner}
                {displayPanel}
                {appearancePanel}
                {moneyPanel}
                {savedNote}
              </>
            }
            trading={tradingPanel}
            side={<SettingsWays title={copyText('view.notifications')} />}
            choices={choices}
          />
          {quickSheet}
        </div>
      </div>
    );
  return (
    <div lang={current.renderedLocale} dir={uiDirection(current.renderedLocale)}>
      <div data-room="settings" data-system="app" className="app-shell app-scope">
        <Grid>
          <PageHead
            title={copyText('view.view')}
            words={copyText('view.choose.how.the.product.feels.on.this')}
            aside={accountStatus === 'synced' ? copyText('view.saved.to.account') : undefined}
          />
          {notSavedBanner}
          <Col span={6} stack="col">
            {displayPanel}
            {appearancePanel}
            {moneyPanel}
            {restoreKey}
            {savedNote}
          </Col>
          <Col span={6} stack="col">
            {tradingPanel}
            <SettingsWays title={copyText('view.notifications')} />
          </Col>
        </Grid>
        {quickSheet}
      </div>
    </div>
  );
}
