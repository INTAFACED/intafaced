import { useRef } from 'react';
import type { ApiKeyList } from '@intafaced/contracts/api-keys';
import { LATEST_API_VERSION } from '@intafaced/contracts/api-versions';
import { Column, Key, Notice, PageHead, Panel, ToolsPage } from '@intafaced/ui/app';
import { AppScope } from '../../shared/app-system';
import { useFocusStep } from '../../shared/focus-step';
import { held } from '../../shared/resource';
import { readDeveloperKeys } from '../account';
import { useSession } from '../session';
import { ChangelogPart, UpcomingPart } from './ChangelogPages';
import { DevelopersRail } from './DevelopersRail';
import { PermissionsPart } from './DocsPages';
import { ErrorsAuthPart } from './ErrorsAuthPart';
import { KeysPanel, liveKeys, RatePanel, StatusPanel, type KeysRead } from './HomeAccount';
import { ChangelogPanel, DownloadsPanel, ExchangePanel, HostsPanel, SamplePanel, StartPanel, SupportPanel } from './HomeGuide';
import { HostsPart } from './HostsRoom';
import { SectionsPart } from './SectionsPart';
import { DataDownloadsPart } from './data-downloads/DataDownloadsRoom';
import { developersCopy } from './developers-copy';
import { homeCopy } from './developers-home-copy';
import { IdempotencyPart } from './idempotency/IdempotencyPart';
import { useRead } from './use-read';

const PARTS = ['hosts', 'downloads', 'permissions', 'idempotency', 'changelog', 'upcoming', 'errors-auth', 'sections'] as const;
export type DevelopersPart = (typeof PARTS)[number];

export const isDevelopersPart = (id: string | null): id is DevelopersPart => (PARTS as readonly (string | null)[]).includes(id);

export function developersPart(search: string): DevelopersPart | undefined {
  const at = new URLSearchParams(search).get('at');
  return isDevelopersPart(at) ? at : undefined;
}

export function DevelopersHome({ at }: { at?: DevelopersPart } = {}) {
  const { t } = developersCopy.useCopy();
  const { t: home } = homeCopy.useCopy();
  return (
    <AppScope label={t('title')}>
      <div data-testid="developers-home" data-room="developers">
        <ToolsPage label={t('title')}>
          <PageHead title={t('title')} words={home('lead')} aside={home('version', { version: LATEST_API_VERSION })} />
          {at ? <PartPage at={at} /> : <HomePanels />}
        </ToolsPage>
      </div>
    </AppScope>
  );
}

function PartPage({ at }: { at: DevelopersPart }) {
  const part = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([at], () => part.current);
  return (
    <>
      <Column span={3}>
        <DevelopersRail at={at} />
      </Column>
      <Column span={9}>
        {at === 'sections' ? (
          <SectionsPart headingRef={part} />
        ) : (
          <Panel>
            <div className="app-partbody app-article" data-reading-rail="760">
              {at === 'hosts' ? <HostsPart headingRef={part} /> : null}
              {at === 'downloads' ? <DataDownloadsPart headingRef={part} /> : null}
              {at === 'permissions' ? <PermissionsPart headingRef={part} /> : null}
              {at === 'idempotency' ? <IdempotencyPart headingRef={part} /> : null}
              {at === 'changelog' ? <ChangelogPart headingRef={part} /> : null}
              {at === 'upcoming' ? <UpcomingPart headingRef={part} /> : null}
              {at === 'errors-auth' ? <ErrorsAuthPart headingRef={part} /> : null}
            </div>
          </Panel>
        )}
      </Column>
    </>
  );
}

function useKeys(): { keys: KeysRead; reload: () => void } {
  const { api, userId, restoring } = useSession();
  const { read, reload } = useRead((signal) => (userId ? readDeveloperKeys(api, signal) : held<ApiKeyList>()), [api, userId]);
  if (!userId) return { keys: { kind: restoring ? 'loading' : 'signed-out' }, reload };
  if (read.status !== 'ready') return { keys: { kind: read.status }, reload };
  return { keys: { kind: 'ready', live: liveKeys(read.data) }, reload };
}

function HomePanels() {
  const { t } = homeCopy.useCopy();
  const { keys, reload } = useKeys();
  return (
    <>
      {keys.kind === 'failed' ? (
        <Notice
          icon="refresh"
          name={t('keysFailed')}
          sub={t('keysFailedSub')}
          action={
            <Key variant="grey" onPress={reload}>
              {t('tryAgain')}
            </Key>
          }
        />
      ) : null}
      <Column span={3}>
        <DevelopersRail />
      </Column>
      <Column span={6}>
        <StartPanel liveKeys={keys.kind === 'ready' ? keys.live.length : keys.kind === 'signed-out' ? 0 : null} />
        <SamplePanel />
        <ExchangePanel />
        <HostsPanel />
        <ChangelogPanel />
      </Column>
      <Column span={3}>
        <KeysPanel keys={keys} />
        <RatePanel keys={keys} />
        <StatusPanel signedIn={keys.kind !== 'signed-out'} />
        <DownloadsPanel />
        <SupportPanel />
      </Column>
    </>
  );
}
