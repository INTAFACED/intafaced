// volt-room: /view
import { copy, t as copyText, Text } from './copy';
import { useMemo, useState } from 'react';
import { Button, Checkbox, Segmented, Select } from '@intafaced/ui/lit';
import { SettingsTemplate } from '@intafaced/ui/lit/templates';
import { UI_DISPLAY_CURRENCIES, type UiDisplayCurrency } from '@intafaced/contracts/ui-view-preferences';
import {
  usePreferences,
  useResolvedTheme,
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
import { customerCopyCoverage, renderedUiLanguage, useCopyRevision } from '../../shared/i18n';
import { canonicalUiLocale, uiLocales, uiLocaleDescriptor, uiDirection } from '../../shared/locale';
import { useRootView } from '../../shared/root-view';

export function ApplyView() {
  const preferences = usePreferences();
  const theme = useResolvedTheme(preferences.theme);
  useCopyRevision();
  const rendered = renderedUiLanguage(preferences.language);
  useRootView({
    theme,
    upColor: preferences.upColor,
    phoneChart: preferences.phoneChart,
    lang: rendered,
    dir: uiDirection(rendered),
  });
  return null;
}
/** The futures desk keeps its own settings (its display, order and chart pages): the way there, where the desk is on. */
function DeskSettingsLink() {
  const { t } = tradingSettingsCopy.useCopy();
  const venue = useVenueMode();
  if (venue.mode !== 'on') return null;
  return (
    <a className="lt-link" href="/trade/futures?open=settings" data-testid="view-desk-settings">
      {t('deskSettings')}
    </a>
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
  // Only languages with written copy are a real choice; the rest would show English under a foreign name.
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
  return (
    <div lang={current.renderedLocale} dir={uiDirection(current.renderedLocale)}>
      <SettingsTemplate
        title={copyText('view.view')}
        description={copyText('view.choose.how.the.product.feels.on.this')}
        state={{ kind: 'ready' }}
        explain={
          <p>
            <Text k="view.explain" />
          </p>
        }
        sections={
          <>
            <section id="view-display">
              <h2>
                <Text k="view.display" />
              </h2>
              <Select
                layout="row"
                label={<Text k="view.language" />}
                aria-label={copyText('view.language')}
                value={preferences.language}
                options={offeredLocales.map((language) => ({
                  value: language.code,
                  label: language.nativeName,
                  lang: language.code,
                  dir: uiDirection(language.code),
                }))}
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
              {currentSave?.language && (
                <p role="status" className="lt-hint">
                  {acknowledgement}
                </p>
              )}
              <Select
                layout="row"
                label={<Text k="view.up.and.down.colors" />}
                aria-label={copyText('view.up.and.down.colors')}
                value={preferences.upColor}
                options={[
                  {
                    value: 'green',
                    label: copyText('view.green.up.red.down'),
                    lang: copy.forLocale(preferences.language).languageFor('view.green.up.red.down'),
                  },
                  {
                    value: 'red',
                    label: copyText('view.red.up.green.down'),
                    lang: copy.forLocale(preferences.language).languageFor('view.red.up.green.down'),
                  },
                ]}
                onChange={(value) => {
                  save({ upColor: value as 'green' | 'red' });
                }}
              />
              <div className="lt-field" data-layout="row">
                <span>
                  <Text k="view.default.view" />
                </span>
                <Segmented
                  label={copyText('view.default.view')}
                  value={preferences.layoutMode}
                  options={[
                    { value: 'simple', label: copyText('view.simple') },
                    { value: 'pro', label: copyText('view.pro') },
                  ]}
                  onChange={(value) => {
                    if (value === 'simple' || value === 'pro') save({ layoutMode: value });
                  }}
                />
                <small>
                  <Text k="view.default.view.hint" />
                </small>
              </div>
              <Toggle
                label={copyText('view.hide.balance.values')}
                checked={preferences.hideBalances}
                onChange={(value) => {
                  save({ hideBalances: value });
                }}
              />
              <Select
                layout="row"
                label={<Text k="view.display.currency" />}
                aria-label={copyText('view.display.currency')}
                value={preferences.displayCurrency}
                options={UI_DISPLAY_CURRENCIES}
                onChange={(value) => {
                  save({ displayCurrency: value as UiDisplayCurrency });
                }}
                hint={<Text k="view.display.currency.hint" />}
              />
              <Select
                layout="row"
                label={<Text k="view.time.zone" />}
                aria-label={copyText('view.time.zone')}
                value={preferences.timeZone}
                options={[
                  'UTC',
                  'UTC+8',
                  {
                    value: 'device',
                    label: copyText('view.device.time.zone'),
                    lang: copy.forLocale(preferences.language).languageFor('view.device.time.zone'),
                  },
                ]}
                onChange={(value) => {
                  save({ timeZone: value as 'UTC' | 'UTC+8' | 'device' });
                }}
                hint={<Text k="view.daily.labels.independent" />}
              />
            </section>
            <TradingSettings />
            <DeskSettingsLink />
            <div className="lt-actions">
              <Button
                tone="secondary"
                onClick={() => {
                  save({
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
                  });
                }}
              >
                <Text k="view.restore.defaults" />
              </Button>
              <p role="status" className="lt-hint">
                {!currentSave?.language && acknowledgement}
              </p>
              {accountStatus === 'not-saved' && (
                <p role="status" className="lt-hint" data-view-sync="not-saved">
                  <Text k="view.account.sync.not.saved" />
                </p>
              )}
            </div>
          </>
        }
      />
    </div>
  );
}
function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <Checkbox layout="row" checked={checked} onCheckedChange={onChange}>
      {label}
    </Checkbox>
  );
}
