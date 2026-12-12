import { copy, t as copyText, Text } from './copy';
import { useMemo, useState } from 'react';
import { Banner, Col, Grid, Icon, Key, PageHead, Panel, Row, Rows, Seg } from '@intafaced/ui/app';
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
import { FixedRow, PickRow, SwitchRow } from './SettingsRows';
import { tradingSettingsCopy } from './trading-settings-copy';
import { useAccountViewStatus } from './ViewSync';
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
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

export function View() {
  const preferences = usePreferences();
  const accountStatus = useAccountViewStatus();
  const observation = usePreferenceObservation();
  const scheme = useResolvedTheme(preferences.theme);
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
  return (
    <div lang={current.renderedLocale} dir={uiDirection(current.renderedLocale)}>
      <div data-room="settings" data-system="app" className="app-shell app-scope">
        <Grid>
          <PageHead
            title={copyText('view.view')}
            words={copyText('view.choose.how.the.product.feels.on.this')}
            aside={accountStatus === 'synced' ? copyText('view.saved.to.account') : undefined}
          />
          {accountStatus === 'not-saved' && (
            <div className="app-c12" data-view-sync="not-saved">
              <Banner
                icon="refresh"
                title={copyText('view.account.sync.not.saved')}
                words={copyText('view.account.sync.not.saved.words')}
              />
            </div>
          )}
          <Col span={6} stack="col">
            <Panel title={copyText('view.display')} id="view-display">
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
            <Panel title={copyText('view.appearance')}>
              <div className="app-optrow">
                <div className="app-optrow__lab">{copyText('view.theme')}</div>
                <div
                  className="app-seg app-seg--n3"
                  role="group"
                  aria-label={copyText('view.theme')}
                  aria-describedby="view-theme-dark-only"
                >
                  <button type="button" aria-pressed={scheme === 'dark'}>
                    {copyText('view.dark')}
                  </button>
                  <button type="button" aria-pressed={scheme === 'light'} disabled>
                    {copyText('view.light')}
                  </button>
                  <button type="button" aria-pressed={false} disabled>
                    {copyText('view.match.device')}
                  </button>
                </div>
                <p className="app-label app-t3" id="view-theme-dark-only">
                  {copyText('view.theme.dark.only')}
                </p>
              </div>
              <Rows>
                <PickRow
                  icon="globe"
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
            <Panel title={copyText('view.money')}>
              <Rows>
                <SwitchRow
                  icon="eye"
                  name={copyText('view.hide.balance.values')}
                  sub={copyText('view.hide.balance.sub')}
                  checked={preferences.hideBalances}
                  onChange={(value) => save({ hideBalances: value })}
                />
              </Rows>
            </Panel>
            <div className="app-restore">
              <Key variant="quiet" onClick={() => save(DEFAULTS)}>
                <Icon name="refresh" small />
                {copyText('view.restore.defaults')}
              </Key>
            </div>
            <p role="status" className="app-pline">
              {!currentSave?.language && acknowledgement}
            </p>
          </Col>
          <Col span={6} stack="col">
            <Panel title={copyText('view.charts.and.trading')} id="view-trading">
              <Rows>
                <PickRow
                  icon="pulse"
                  name={copyText('view.up.and.down.colors')}
                  sub={colours.find((colour) => colour.value === preferences.upColor)?.label}
                  chosen={preferences.upColor}
                  options={colours}
                  onChoose={(value) => save({ upColor: value as 'green' | 'red' })}
                />
              </Rows>
              <div className="app-optrow">
                <div className="app-optrow__lab">{copyText('view.chart.on.phone')}</div>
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
              </div>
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
                <SwitchRow
                  name={copyText('view.show.old.fills')}
                  checked={preferences.showFills}
                  onChange={(showFills) => save({ showFills })}
                />
                <FixedRow
                  name={copyText('view.confirm.before.send')}
                  sub={copyText('view.confirm.send.locked')}
                  on={copyText('view.fixed.on')}
                />
                <SwitchRow
                  name={copyText('view.confirm.before.cancel')}
                  checked={preferences.confirmCancel}
                  onChange={(confirmCancel) => save({ confirmCancel })}
                />
              </Rows>
            </Panel>
            <SettingsWays title={copyText('view.notifications')} />
          </Col>
        </Grid>
        {quick && <QuickSizesSheet onClose={() => setQuick(false)} foot={<DeskSettingsLink />} />}
      </div>
    </div>
  );
}
