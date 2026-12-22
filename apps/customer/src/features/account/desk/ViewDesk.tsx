import { useId, type ReactNode } from 'react';
import { Icon, Pairs, Pane, PaneEmpty, PaneRow, PaneStack, Stats, Workspace, type Stat } from '@intafaced/ui/app';
import { dates } from '../../../data';
import { deviceName } from '../devices-api';
import { usePreferences } from '../../../shared/preferences';
import { uiLocales } from '../../../shared/locale';
import { useVerificationLevel } from '../screen/hub';
import { AccountDesk } from './AccountDesk';
import { deskCopy } from './copy';
import { useAccountFacts } from './facts';

export type Choice = { key: string; label: string; now: string | boolean; was: string | boolean };

function ChoicesPane({ choices }: { choices: readonly Choice[] }) {
  const { t } = deskCopy.useCopy();
  const word = (value: string | boolean) => (typeof value === 'boolean' ? t(value ? 'choiceOn' : 'choiceOff') : value);
  const changed = choices.filter((choice) => choice.now !== choice.was).length;
  return (
    <Pane
      title={t('choicesTitle')}
      count={changed === 0 ? t('choicesNone') : t('choicesChanged', { count: changed })}
      flush
      testId="settings-choices"
    >
      <table className="acc-table acc-choices">
        <thead>
          <tr>
            <th scope="col">{t('choiceName')}</th>
            <th scope="col">{t('choiceNow')}</th>
            <th scope="col">{t('choiceDefault')}</th>
            <th scope="col">
              <span className="app-sr">{t('choiceState')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {choices.map((choice) => (
            <tr key={choice.key} data-changed={choice.now !== choice.was || undefined}>
              <th scope="row">{choice.label}</th>
              <td>{word(choice.now)}</td>
              <td>{word(choice.was)}</td>
              <td>{choice.now !== choice.was ? t('choiceMine') : t('choiceSame')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Pane>
  );
}

function ReachPane({ facts, kept }: { facts: ReturnType<typeof useAccountFacts>; kept: 'account' | 'device' | 'not-saved' }) {
  const { t } = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const list = facts.sessions.list;
  return (
    <Pane title={t('reachTitle')} sub={t(kept === 'account' ? 'reachAccount' : 'reachDevice')} testId="settings-reach">
      {kept !== 'account' ? (
        <PaneEmpty>{t('reachOnlyHere')}</PaneEmpty>
      ) : list === null ? (
        <PaneEmpty>{facts.sessions.resource.status === 'failed' ? t('unread') : t('reading')}</PaneEmpty>
      ) : (
        <Pairs
          label={t('reachTitle')}
          items={list.map((device) => ({
            key: device.familyId,
            label: deviceName(device) ?? t('reachUnnamed'),
            value: device.isCurrent ? t('reachHere') : t('reachSeen', { time: dates.stamp(device.lastUsedAt, timeZone) }),
          }))}
        />
      )}
    </Pane>
  );
}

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
  choices,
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
  choices: readonly Choice[];
}) {
  const { t } = deskCopy.useCopy();
  const heading = useId();
  const facts = useAccountFacts(useVerificationLevel());
  const preferences = usePreferences();
  const language = uiLocales.find((entry) => entry.code === preferences.language)?.nativeName ?? preferences.language;
  const stats: Stat[] = [
    {
      key: 'kept',
      label: t('statKept'),
      value: t(kept === 'account' ? 'keptAccount' : kept === 'device' ? 'keptDevice' : 'keptNot'),
      sub: t(kept === 'account' ? 'keptAccountSub' : kept === 'device' ? 'keptDeviceSub' : 'keptNotSub'),
    },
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
        <PaneRow fill cols="minmax(0, 2fr) minmax(0, 1fr)">
          <PaneStack>
            <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
              <div className="acc-old acc-column acc-settings">{general}</div>
              <div className="acc-old acc-column acc-settings">{trading}</div>
            </PaneRow>
            <ChoicesPane choices={choices} />
          </PaneStack>
          <PaneStack>
            <div className="acc-old acc-column acc-settings">{side}</div>
            <ReachPane facts={facts} kept={kept} />
          </PaneStack>
        </PaneRow>
      </Workspace>
    </AccountDesk>
  );
}
