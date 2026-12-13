import { useMemo } from 'react';
import { Tag } from '@intafaced/ui/lit';
import { navigate } from '../../../app/location';
import { usePreferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { createProtocolApi } from '../api';
import { SUBNAV, type ProtocolSnapshot, type Slug } from '../blockers';
import { protocolCopy as copy } from '../copy';
import type { ChainRef } from '../NetworkPanels';
import { Actions, toSource } from './answer';
import { Tabs } from './parts';

type Translate = ReturnType<typeof copy.forLocale>['t'];
type ProtocolApi = ReturnType<typeof createProtocolApi>;

interface TabRoomData {
  t: Translate;
  api: ProtocolApi;
  transport: ReturnType<typeof useApi>;
  chain: ChainRef;
  indexer: ReturnType<typeof useReads>['indexer'];
  dex: ReturnType<typeof useReads>['dex'];
}

function useReads(api: ProtocolApi, slug: Slug) {
  const key = `protocol-room:${slug}`;
  const chain = useResource((signal) => api.chainStatus(signal), `${key}:chain`),
    audit = useResource((signal) => api.auditStatus(signal), `${key}:audit`),
    indexer = useResource((signal) => api.indexerStatus(signal), `${key}:indexer`),
    dex = useResource((signal) => api.dexHealth(signal), `${key}:dex`),
    health = useResource((signal) => api.health(signal), `${key}:health`);
  return { chain, audit, indexer, dex, health };
}

export function Banner() {
  const { language } = usePreferences();
  const { t } = copy.forLocale(language);
  return (
    <p className="lt-hint">
      <span>{t('bannerLine')}</span> <Tag>{t('bannerPill')}</Tag>
    </p>
  );
}

export function useProtocolTab(slug: Slug, tab: string) {
  const { language } = usePreferences();
  const { t, renderedLocale } = copy.forLocale(language);
  const transport = useApi();
  const api = useMemo(() => createProtocolApi(transport), [transport]);
  const { chain, audit, indexer, dex, health } = useReads(api, slug);
  const snapshot: ProtocolSnapshot = {
    chain: toSource(chain),
    audit: toSource(audit),
    indexer: toSource(indexer),
    dex: toSource(dex),
    health: toSource(health),
  };
  const chainRef: ChainRef =
    chain.resource.status === 'ready'
      ? { status: 'ready', chainId: chain.resource.data.configuredChainId }
      : chain.resource.status === 'failed'
        ? { status: 'failed', failure: chain.resource.failure, reload: chain.reload }
        : { status: 'loading' };
  const room: TabRoomData = { t, api, transport, chain: chainRef, indexer, dex };
  const tabs = SUBNAV[slug];
  const actions = tabs.find((entry) => entry.id === tab)?.actions ?? [];
  return {
    room,
    reads: { chain, health },
    lang: renderedLocale,
    title: slug === 'chain' ? t('titleChain') : slug === 'dex' ? t('titleDex') : t('titleProtocol'),
    description: slug === 'chain' ? t('descChain') : slug === 'dex' ? t('descDex') : t('descProtocol'),
    sections: (
      <Tabs
        label={t('subnav')}
        items={tabs.map((entry) => entry.id)}
        value={tab}
        onChange={(id) => navigate(id === tabs[0]!.id ? `/${slug}` : `/${slug}/${id}`)}
        labels={Object.fromEntries(tabs.map((entry) => [entry.id, t(`tab_${entry.id}` as 'tab_status')]))}
      />
    ),
    actions: <Actions actions={actions} snapshot={snapshot} t={t} />,
  };
}
