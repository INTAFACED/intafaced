import { useId, type ReactNode } from 'react';
import { Icon, PaneRow, PaneStack, Stats, Workspace, type Stat } from '@intafaced/ui/app';
import { usePreferences, useResolvedTheme } from '../../../shared/preferences';
import { uiLocales } from '../../../shared/locale';
import { useVerificationLevel } from '../screen/hub';
import { AccountDesk } from './AccountDesk';
import { deskCopy } from './copy';
import { useAccountFacts } from './facts';

export function ViewDesk({
  title,
  words,
  saved,
  tools,
  kept,
  coverage,
  general,
  trading,
  side,
}: {
  title: string;
  words: string;
  saved?: string;
  tools: ReactNode;
  kept: 'account' | 'device' | 'not-saved';
  coverage: { language: string; english: boolean; written: number; total: number };
  general: ReactNode;
  trading: ReactNode;
  side: ReactNode;
}) {
  const { t } = deskCopy.useCopy();
  const heading = useId();
  const facts = useAccountFacts(useVerificationLevel());
  const preferences = usePreferences();
  const drawn = useResolvedTheme(preferences.theme);
  const language = uiLocales.find((entry) => entry.code === preferences.language)?.nativeName ?? preferences.language;
  const stats: Stat[] = [
    {
      key: 'kept',
      label: t('statKept'),
      value: t(kept === 'account' ? 'keptAccount' : kept === 'device' ? 'keptDevice' : 'keptNot'),
      sub: t(kept === 'account' ? 'keptAccountSub' : kept === 'device' ? 'keptDeviceSub' : 'keptNotSub'),
    },
    { key: 'theme', label: t('prefTheme'), value: t(drawn === 'light' ? 'light' : 'dark') },
    {
      key: 'language',
      label: t('prefLanguage'),
      value: <span lang={preferences.language}>{language}</span>,
    },
    {
      key: 'translated',
      label: t('statTranslated'),
      value: coverage.english ? t('translatedSource') : t('translatedCount', { written: coverage.written, total: coverage.total }),
      sub: coverage.english ? undefined : t('translatedSub', { language: coverage.language }),
    },
    { key: 'currency', label: t('prefCurrency'), value: preferences.displayCurrency },
    {
      key: 'zone',
      label: t('prefZone'),
      value: preferences.timeZone === 'device' ? t('prefZoneDevice') : preferences.timeZone,
      sub: preferences.timeZone === 'device' ? t('zoneSubDevice') : undefined,
    },
    {
      key: 'balances',
      label: t('prefBalances'),
      value: t(preferences.hideBalances ? 'prefBalancesHidden' : 'prefBalancesShown'),
      sub: t('balancesSubHidden'),
    },
    { key: 'up', label: t('prefUp'), value: t(preferences.upColor === 'red' ? 'prefUpRed' : 'prefUpGreen') },
  ];
  return (
    <AccountDesk here="display" facts={facts}>
      <Workspace label={title}>
        <section className="acc-head" aria-labelledby={heading}>
          <div className="acc-head__who">
            <span className="acc-disc" aria-hidden="true">
              <Icon name="sliders" small />
            </span>
            <div className="acc-head__names">
              <h1 className="app-title" id={heading}>
                {title}
              </h1>
              <p>{words}</p>
            </div>
            <div className="acc-head__tags">
              {saved ? <span className="acc-quiet">{saved}</span> : null}
              {tools}
            </div>
          </div>
          <Stats items={stats} label={t('savedWhere')} />
        </section>
        <PaneRow fill cols="minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)">
          <PaneStack>
            <div className="acc-old acc-column acc-settings">{general}</div>
          </PaneStack>
          <PaneStack>
            <div className="acc-old acc-column acc-settings">{trading}</div>
          </PaneStack>
          <PaneStack>
            <div className="acc-old acc-column acc-settings">{side}</div>
          </PaneStack>
        </PaneRow>
      </Workspace>
    </AccountDesk>
  );
}
