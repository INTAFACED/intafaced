import { copy, t as copyText, Text } from './copy';
import { useMemo, useState } from 'react';
import { Banner, ChooseField, Col, Fields, Grid, Key, OptRow, Panel, PanelKeys, PLine, Seg, Choice } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-account.css';
import { UI_DISPLAY_CURRENCIES, type UiDisplayCurrency } from '@intafaced/contracts/ui-view-preferences';
import {
  usePreferences,
  savePreferences,
  type Preferences,
  type PreferencePersistence,
  currentPreferences,
  currentPreferenceObservation,
  usePreferenceObservation,
} from '../../shared/preferences';
import { useVenueMode } from '../trade';
import { TradingSettings } from './TradingSettings';
import { tradingSettingsCopy } from './trading-settings-copy';
import { useAccountViewStatus } from './ViewSync';
import { customerCopyCoverage, useCopyRevision } from '../../shared/i18n';
import { canonicalUiLocale, uiLocales, uiLocaleDescriptor, uiDirection } from '../../shared/locale';

const DEFAULTS: Partial<Preferences> = {
  theme: 'dark',
  layoutMode: 'simple',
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

export function View() {
  const preferences = usePreferences();
  const accountStatus = useAccountViewStatus();
  const observation = usePreferenceObservation();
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
  return (
    <div lang={current.renderedLocale} dir={uiDirection(current.renderedLocale)}>
      <div data-room="settings" data-system="app" className="app-shell app-scope">
        <Grid>
          <header className="app-c12 app-pagehead">
            <h1 className="app-title">{copyText('view.view')}</h1>
            <p className="app-label app-t2">{copyText('view.choose.how.the.product.feels.on.this')}</p>
          </header>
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
              <OptRow name={copyText('view.default.view')}>
                <Seg
                  pressed
                  inPage
                  label={copyText('view.default.view')}
                  chosen={preferences.layoutMode}
                  onChoose={(value) => save({ layoutMode: value })}
                  options={[
                    { id: 'simple', label: copyText('view.simple') },
                    { id: 'pro', label: copyText('view.pro') },
                  ]}
                />
              </OptRow>
              <PLine>{copyText('view.default.view.hint')}</PLine>
              <div className="app-optrow">
                <Fields>
                  <ChooseField
                    label={copyText('view.display.currency')}
                    value={preferences.displayCurrency}
                    options={UI_DISPLAY_CURRENCIES.map((code) => ({ value: code, label: code }))}
                    onChange={(value) => save({ displayCurrency: value as UiDisplayCurrency })}
                    hint={copyText('view.display.currency.hint')}
                  />
                  <ChooseField
                    label={copyText('view.time.zone')}
                    value={preferences.timeZone}
                    options={[
                      { value: 'UTC', label: 'UTC' },
                      { value: 'UTC+8', label: 'UTC+8' },
                      { value: 'device', label: copyText('view.device.time.zone'), lang: langOf('view.device.time.zone') },
                    ]}
                    onChange={(value) => save({ timeZone: value as 'UTC' | 'UTC+8' | 'device' })}
                    hint={copyText('view.daily.labels.independent')}
                  />
                </Fields>
              </div>
            </Panel>
            <Panel title={copyText('view.appearance')}>
              <div className="app-optrow">
                <Fields>
                  <ChooseField
                    label={copyText('view.language')}
                    value={preferences.language}
                    options={offeredLocales.map((language) => ({ value: language.code, label: language.nativeName, lang: language.code }))}
                    onChange={(value) => {
                      const language = canonicalUiLocale(value);
                      if (language) save({ language });
                    }}
                    hint={
                      !hasWritten ? (
                        <Text k="view.language.fallback" params={{ language: descriptor.englishName }} />
                      ) : hasFallback ? (
                        <Text k="view.language.partial" params={{ language: descriptor.englishName }} />
                      ) : (
                        <Text k="view.published.translations.are.used.where.available.new" />
                      )
                    }
                  />
                </Fields>
              </div>
              {currentSave?.language && (
                <p role="status" className="app-pline">
                  {acknowledgement}
                </p>
              )}
            </Panel>
            <Panel title={copyText('view.money')}>
              <div className="app-optrow">
                <Choice checked={preferences.hideBalances} onChange={(value) => save({ hideBalances: value })}>
                  {copyText('view.hide.balance.values')}
                </Choice>
              </div>
            </Panel>
            <PanelKeys>
              <Key variant="quiet" onClick={() => save(DEFAULTS)}>
                {copyText('view.restore.defaults')}
              </Key>
            </PanelKeys>
            <p role="status" className="app-pline">
              {!currentSave?.language && acknowledgement}
            </p>
            <PLine>{copyText('view.explain')}</PLine>
          </Col>
          <Col span={6} stack="col">
            <Panel title={copyText('view.charts.and.trading')}>
              <div className="app-optrow">
                <Fields>
                  <ChooseField
                    label={copyText('view.up.and.down.colors')}
                    value={preferences.upColor}
                    options={[
                      { value: 'green', label: copyText('view.green.up.red.down'), lang: langOf('view.green.up.red.down') },
                      { value: 'red', label: copyText('view.red.up.green.down'), lang: langOf('view.red.up.green.down') },
                    ]}
                    onChange={(value) => save({ upColor: value as 'green' | 'red' })}
                  />
                </Fields>
              </div>
            </Panel>
            <TradingSettings foot={<DeskSettingsLink />} />
          </Col>
        </Grid>
      </div>
    </div>
  );
}
