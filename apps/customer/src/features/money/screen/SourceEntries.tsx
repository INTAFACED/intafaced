import { ArrowLeft } from 'lucide-react';
import { RecordListTemplate, type RoomState } from '@intafaced/ui/lit/templates';
import { navigate } from './deps';
import type { VenueUp } from '../../trade';
import { usePreferences } from '../../../shared/preferences';
import { NO_FILTERS } from './activity-filter';
import type { SourceKind } from './activity-sources';
import { assetFromPath, balanceEntriesHref } from './balance-entries-model';
import { SourceActivity } from './SourceActivity';
import { whereCopy } from './where-it-sits-copy';
import { SourceEntriesDesk, useDesk } from './SourceEntriesDesk';

const SOURCES: readonly SourceKind[] = ['wallet', 'venue', 'partner'];
const READY: RoomState = { kind: 'ready' };

function sourceFromSearch(search: string): SourceKind | null {
  const value = new URLSearchParams(search).get('source');
  return SOURCES.includes(value as SourceKind) ? (value as SourceKind) : null;
}

export function asksForSourceRecords(search: string): boolean {
  const value = new URLSearchParams(search).get('source');
  return value === 'all' || SOURCES.includes(value as SourceKind);
}

function Link({ href, current, plain = false, children }: { href: string; current: boolean; plain?: boolean; children: React.ReactNode }) {
  const buttonClass = plain ? 'money-desk__tool' : current ? 'lt-button lt-button-primary' : 'lt-button lt-button-secondary';
  return (
    <a
      className={buttonClass}
      aria-current={current ? 'true' : undefined}
      href={href}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        navigate(href);
      }}
    >
      {children}
    </a>
  );
}

export function SourceEntries({
  status,
  rawAsset,
  search,
  onAskAgain,
}: {
  status: VenueUp | null;
  rawAsset: string;
  search: string;
  onAskAgain: () => void;
}) {
  const { t } = whereCopy.useCopy();
  const { hideBalances } = usePreferences();
  const desktop = useDesk();
  const asset = assetFromPath(rawAsset);
  const source = sourceFromSearch(search);
  const sourceName = (kind: SourceKind) =>
    kind === 'wallet'
      ? t('Wallet title')
      : kind === 'venue'
        ? status
          ? t('Venue title', { venue: status.venue.displayName })
          : t('Venue title unnamed')
        : t('Partner title unnamed');
  const title = source ? t('Records title source', { asset, source: sourceName(source) }) : t('Records title', { asset });
  const marker = (
    <span className="lt-sr" data-testid="source-records-title" data-asset={asset} data-source={source ?? ''}>
      {title}
    </span>
  );
  const list = (
    <SourceActivity
      status={status}
      filters={NO_FILTERS}
      asset={asset}
      hidden={hideBalances}
      source={source}
      includeOrders={false}
      onAskAgain={onAskAgain}
    />
  );
  if (desktop)
    return (
      <SourceEntriesDesk
        title={t('Records title', { asset })}
        intro={t('Records intro')}
        back={
          <Link href="/money" current={false} plain>
            <ArrowLeft size={14} aria-hidden="true" />
            {t('Records back')}
          </Link>
        }
        tabsLabel={t('Source')}
        value={source ?? 'all'}
        tabs={[
          { id: 'all', label: t('Records all sources'), href: `${balanceEntriesHref(asset)}?source=all` },
          ...SOURCES.map((kind) => ({ id: kind, label: sourceName(kind), href: `${balanceEntriesHref(asset)}?source=${kind}` })),
        ]}
      >
        {marker}
        {list}
      </SourceEntriesDesk>
    );
  return (
    <div data-testid="if-money">
      <RecordListTemplate
        title={title}
        description={t('Records intro')}
        state={READY}
        roomAction={
          <Link href="/money" current={false}>
            <ArrowLeft size={16} aria-hidden="true" />
            {t('Records back')}
          </Link>
        }
        filters={
          <div className="lt-stack-tight">
            {marker}
            <div className="lt-actions" role="group" aria-label={t('Source')}>
              <Link href={`${balanceEntriesHref(asset)}?source=all`} current={source === null}>
                {t('Records all sources')}
              </Link>
              {SOURCES.map((kind) => (
                <Link key={kind} href={`${balanceEntriesHref(asset)}?source=${kind}`} current={source === kind}>
                  {sourceName(kind)}
                </Link>
              ))}
            </div>
          </div>
        }
        list={list}
      />
    </div>
  );
}
