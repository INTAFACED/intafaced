import { useState } from 'react';
import { historyDatasetsResponseSchema, HISTORY_DATASETS_PATH } from '@intafaced/contracts/trade-history';
import {
  ChipGroup,
  CodeBlock,
  Fail,
  Icon,
  IconKey,
  Ident,
  Key,
  Note,
  OnlyOn,
  Panel,
  PanelKeys,
  PanelLink,
  Row,
  Rows,
  Skel,
  StatusWord,
  Table,
  Tag,
  type IconName,
} from '@intafaced/ui/app';
import { marketName } from '../../data/market-name';
import { readChangelog, readUpcomingChanges } from '../../shared/notify-reads';
import { useTimeout } from '../../shared/outside';
import { isTestBuild } from '../../shared/test-build';
import { useSession } from '../session';
import { ALL_SECTIONS, useBotPolicyUnset } from './DevelopersRail';
import { developersCopy } from './developers-copy';
import { homeCopy } from './developers-home-copy';
import { liveCopy } from './developers-live-copy';
import { hostTable } from './developers-model';
import { hostsView, readDeveloperHosts } from './developers-values';
import { fileSize, shortDay, shortHash } from './home-format';
import { orderSample, SAMPLE_LANGUAGES, type SampleLanguage } from './order-sample';
import { useRead } from './use-read';

const NEWEST = 4;
const FILES = 3;

function CopyKey({ value, label }: { value: string; label: string }) {
  const { t } = homeCopy.useCopy();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [presses, setPresses] = useState(0);
  useTimeout(() => setState('idle'), presses > 0 ? 2000 : null, presses);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
    setPresses((count) => count + 1);
  }
  return (
    <>
      <IconKey icon={state === 'copied' ? 'check' : 'copy'} label={label} onPress={() => void copy()} />
      <span className="app-sr" role="status">
        {state === 'copied' ? t('copied') : state === 'failed' ? t('copyFailed') : ''}
      </span>
    </>
  );
}

function Retry({ onPress }: { onPress: () => void }) {
  const { t } = homeCopy.useCopy();
  return (
    <Key variant="grey" onPress={onPress}>
      {t('tryAgain')}
    </Key>
  );
}

const lead = (name: IconName) => <Icon name={name} small />;

export function StartPanel({ liveKeys }: { liveKeys: number | null }) {
  const { t } = homeCopy.useCopy();
  return (
    <Panel label={t('startTitle')}>
      <Ident icon="code" name={t('startTitle')} sub={t(isTestBuild() ? 'startSubTest' : 'startSub')} />
      <Rows>
        <li>
          <Row
            href={liveKeys ? '/uc/safe/api-keys' : '/uc/safe/api-keys/new'}
            lead={lead('key')}
            name={t('stepKey')}
            sub={t('stepKeySub')}
            trailing={
              liveKeys === null ? undefined : liveKeys === 0 ? (
                <StatusWord tone="waiting">{t('noKeyYet')}</StatusWord>
              ) : (
                <span className="app-label app-t2">{t('keyCount', { count: liveKeys })}</span>
              )
            }
            chevron
          />
        </li>
        <li>
          <Row href="/developers/authentication" lead={lead('lock')} name={t('stepSign')} sub={t('stepSignSub')} chevron />
        </li>
        <li>
          <Row href="/developers/idempotency" lead={lead('check')} name={t('stepOrder')} sub={t('stepOrderSub')} chevron />
        </li>
      </Rows>
      <OnlyOn on="phone">
        <div>
          <PanelKeys>
            <Key variant="lime" href="/uc/safe/api-keys/new">
              <Icon name="plus" small />
              {t('createKey')}
            </Key>
            <Key variant="grey" href="/developers/reference">
              <Icon name="book" small />
              {t('openReference')}
            </Key>
          </PanelKeys>
        </div>
      </OnlyOn>
    </Panel>
  );
}

export function SamplePanel() {
  const { t } = homeCopy.useCopy();
  const [language, setLanguage] = useState<SampleLanguage>('curl');
  const code = orderSample(language, globalThis.window?.location?.origin ?? '');
  return (
    <Panel title={t('sampleTitle')} headingId="dev-sample" action={<CopyKey value={code} label={t('sampleCopy')} />}>
      <CodeBlock
        short
        code={code}
        label={t('sampleTitle')}
        head={
          <ChipGroup
            label={t('sampleLanguage')}
            chosen={language}
            onChoose={setLanguage}
            options={SAMPLE_LANGUAGES.map((id) => ({ id, label: t(`sample_${id}` as const) }))}
          />
        }
      />
    </Panel>
  );
}

export function ExchangePanel() {
  const { t } = homeCopy.useCopy();
  const { t: portal } = developersCopy.useCopy();
  const botPolicyUnset = useBotPolicyUnset();
  return (
    <Panel
      surface="ledger"
      title={portal('audience_exchange')}
      headingId="dev-exchange-api"
      action={
        <PanelLink plain href={ALL_SECTIONS}>
          {t('exchangeNeedsKey')}
        </PanelLink>
      }
    >
      <Rows>
        <li>
          <Row
            href="/developers/reference"
            lead={lead('book')}
            name={portal('section_reference')}
            sub={t('referenceSub')}
            trailing={<span className="app-label app-t2">{t('referenceFile')}</span>}
            chevron
          />
        </li>
        <li>
          <Row href="/developers/errors" lead={lead('alert')} name={portal('section_errors')} sub={t('errorsSub')} chevron />
        </li>
        <li>
          <Row href="/developers/order-types" lead={lead('layers')} name={portal('section_order_types')} sub={t('orderTypesSub')} chevron />
        </li>
        <li>
          <Row
            href="/developers/idempotency"
            lead={lead('repeat')}
            name={portal('section_idempotency')}
            sub={t('idempotencySub')}
            chevron
          />
        </li>
        <li>
          <Row
            href="/developers/bot-policy"
            lead={lead('doc')}
            name={portal('section_bot_policy')}
            sub={t('botPolicySub')}
            trailing={botPolicyUnset ? <StatusWord>{t('notPublished')}</StatusWord> : undefined}
            chevron={!botPolicyUnset}
          />
        </li>
      </Rows>
    </Panel>
  );
}

export function HostsPanel() {
  const { t } = homeCopy.useCopy();
  const { t: portal } = developersCopy.useCopy();
  const { api } = useSession();
  const { read, reload } = useRead((signal) => readDeveloperHosts(api, signal), [api]);
  const view = hostsView(read);
  const rows =
    view.kind === 'table'
      ? hostTable(view.read).filter(
          (row) => row.environment === 'production' || (row.environment !== 'regional' && row.cell.state === 'set'),
        )
      : [];
  const unset = portal('hostUnset');
  return (
    <Panel
      surface="ledger"
      title={portal('hostsTitle')}
      headingId="dev-home-hosts"
      action={
        <PanelLink plain href="/developers/hosts">
          {t('hostsBy')}
        </PanelLink>
      }
      testId="developers-home-hosts"
    >
      {view.kind === 'loading' ? (
        <Skel rows={6} label={t('loading')} />
      ) : view.kind === 'failed' ? (
        <Fail name={t('hostsFailed')} action={<Retry onPress={reload} />} />
      ) : (
        <>
          <OnlyOn on="phone">
            <div>
              <Rows>
                {rows.map((row) => (
                  <li key={`${row.protocol}:${row.environment}`}>
                    <Row
                      name={`${portal(`protocol_${row.protocol}` as const)} · ${portal(`environment_${row.environment}` as const)}`}
                      sub={row.cell.state === 'set' ? <span className="app-mono">{row.cell.host}</span> : unset}
                    />
                  </li>
                ))}
              </Rows>
            </div>
          </OnlyOn>
          <OnlyOn on="desktop">
            <div>
              <div className="app-devhosts">
                <Table
                  label={portal('hostsTitle')}
                  columns={[
                    { id: 'protocol', label: portal('colProtocol'), start: true },
                    { id: 'environment', label: portal('colEnvironment'), start: true },
                    { id: 'host', label: portal('colHost'), start: true },
                    { id: 'copy', label: '' },
                  ]}
                  rows={rows.map((row) => ({
                    id: `${row.protocol}:${row.environment}`,
                    cells: {
                      protocol: portal(`protocol_${row.protocol}` as const),
                      environment: <span className="app-label app-t2">{portal(`environment_${row.environment}` as const)}</span>,
                      host:
                        row.cell.state === 'set' ? (
                          <span className="app-mono">{row.cell.host}</span>
                        ) : (
                          <span className="app-t3">{unset}</span>
                        ),
                      copy:
                        row.cell.state === 'set' ? <CopyKey value={row.cell.host} label={t('hostCopy', { host: row.cell.host })} /> : null,
                    },
                  }))}
                />
              </div>
            </div>
          </OnlyOn>
        </>
      )}
    </Panel>
  );
}

export function ChangelogPanel() {
  const { t } = homeCopy.useCopy();
  const { t: portal } = developersCopy.useCopy();
  const { t: live, requestedLocale } = liveCopy.useCopy();
  const { api } = useSession();
  const { read, reload } = useRead(
    (signal) => readChangelog(api, { area: null, breaking: false }, requestedLocale, signal),
    [api, requestedLocale],
  );
  const { read: ahead } = useRead((signal) => readUpcomingChanges(api, requestedLocale, signal), [api, requestedLocale]);
  const coming = ahead.status === 'ready' ? ahead.data.upcoming.length : 0;
  return (
    <Panel
      surface="ledger"
      title={portal('section_changelog')}
      headingId="dev-home-changelog"
      count={
        coming > 0 ? (
          <OnlyOn on="desktop">
            <a href="/developers/changelog/upcoming">{t('changelogUpcoming', { count: coming })}</a>
          </OnlyOn>
        ) : undefined
      }
      action={
        <PanelLink plain href="/notice">
          {t('notices')}
        </PanelLink>
      }
    >
      {read.status === 'loading' ? (
        <Skel rows={NEWEST} label={t('loading')} />
      ) : read.status === 'failed' ? (
        <Fail name={t('changelogFailed')} action={<Retry onPress={reload} />} />
      ) : read.data.length === 0 ? (
        <Note name={t('changelogNone')} sub={t('changelogNoneSub')} />
      ) : (
        <Rows>
          {read.data.slice(0, NEWEST).map((entry) => {
            const breaking = entry.changelog?.breaking === true;
            const day = entry.publishedAt ? shortDay(entry.publishedAt) : t('dateNotSet');
            const area = entry.changelog ? live(`area_${entry.changelog.area}` as const) : live('areaNotSet');
            return (
              <li key={entry.id}>
                <Row
                  href="/developers/changelog"
                  lead={lead(breaking ? 'alert' : 'doc')}
                  name={entry.title}
                  sub={`${day} · ${area}`}
                  trailing={breaking ? <Tag>{live('breaking')}</Tag> : undefined}
                  chevron
                />
              </li>
            );
          })}
        </Rows>
      )}
    </Panel>
  );
}

export function DownloadsPanel() {
  const { t } = homeCopy.useCopy();
  const { api } = useSession();
  const { read, reload } = useRead(
    (signal) => api.rest(HISTORY_DATASETS_PATH.replace(/^\/api\/v1/, ''), historyDatasetsResponseSchema, { signal }),
    [api, 'datasets'],
  );
  return (
    <Panel surface="ledger" title={t('downloadsTitle')} headingId="dev-home-downloads">
      {read.status === 'loading' ? (
        <Skel rows={FILES} label={t('loading')} />
      ) : read.status === 'failed' ? (
        <Fail name={t('downloadsFailed')} action={<Retry onPress={reload} />} />
      ) : read.data.datasets.length === 0 ? (
        <Note
          name={t('downloadsNone')}
          sub={t('downloadsNoneSub')}
          keys={<PanelLink href="/developers/downloads">{t('downloadsTitle')}</PanelLink>}
        />
      ) : (
        <Rows>
          {read.data.datasets.slice(0, FILES).map((file) => (
            <li key={file.id}>
              <Row
                href="/developers/downloads"
                lead={lead('file')}
                name={t('fileName', { market: marketName(file.symbol), kind: t(`kind_${file.kind}` as const) })}
                sub={
                  <>
                    {shortDay(file.day)} · {fileSize(file.byteLength)} · sha256 <span className="app-mono">{shortHash(file.sha256)}</span>
                  </>
                }
                chevron
              />
            </li>
          ))}
        </Rows>
      )}
    </Panel>
  );
}

export function SupportPanel() {
  const { t } = homeCopy.useCopy();
  return (
    <Panel surface="ledger" title={t('supportTitle')} headingId="dev-home-support">
      <Rows>
        <li>
          <Row href="/developers/support" lead={lead('help')} name={t('supportAsk')} sub={t('supportAskSub')} chevron />
        </li>
      </Rows>
    </Panel>
  );
}
