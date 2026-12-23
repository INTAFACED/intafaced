import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { BANK_ACTIVITY_NOTES } from '@intafaced/contracts/bank-activity-procedures';
import { Grid, PageHead, Pane, Skel, useAppProduct, Workspace } from '@intafaced/ui/app';
import { classifyRefusal } from '../../../data/refusal-codes';
import { useWhenSet } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { useDebouncedValue } from '../../../shared/use-debounced';
import { APP_CHAIN_ID, WalletProvider } from '../../protocol';
import { useSession } from '../../session';
import { useTradingAddress, useVenueMode, VenueReconnecting, type VenueMode, type VenueUp } from '../../trade';
import { AppFrame } from './activity-app';
import { ActivityBoard, type BoardRead } from './ActivityBoard';
import { useActivityScope } from './ActivityNoteField';
import { ActivityView } from './ActivityViews';
import { activityCsv, sourceCsv, sourceCsvCount } from './activity-csv';
import { ledgerEntries, PLACE, sourceEntries, type Entry } from './activity-entries';
import { askedOfTheBank, NO_FILTERS, serverOptions, type ActivityFilters } from './activity-filter';
import { activityPageCopy } from './activity-page-copy';
import { previousActivity, rememberActivity, type ActivityVisit } from './activity-return';
import { useActivityReading, type Part } from './activity-reading';
import { fillFromSearch, groupActivityPages, lineGroups, titleOf, viewFromSearch } from './activity-view';
import { moneyCopy } from './copy';
import { useActivity, type ActivityItem } from './deps';
import { AskedAgain, TradingUnread, useTradingRead } from './trading-read';

function useSavedNotes() {
  const [saved, setSaved] = useState<ReadonlyMap<string, string>>(new Map());
  const onNote = useCallback((id: string, text: string) => setSaved((was) => new Map(was).set(id, text)), []);
  return { saved, onNote };
}

export default function Activity({ search }: { search: string }) {
  return <AskedAgain>{(askAgain) => <Room search={search} askAgain={askAgain} />}</AskedAgain>;
}

function Room({ search, askAgain }: { search: string; askAgain: () => void }) {
  const { t } = activityPageCopy.useCopy();
  const scope = useActivityScope();
  const venue = useVenueMode();
  const trading = useTradingRead(venue);
  const status = venue.mode === 'on' && venue.status.available ? venue.status : null;
  const fillOnLedger = venue.mode !== 'checking' && !status && fillFromSearch(search) !== null;
  const view = viewFromSearch(search) ?? (fillOnLedger ? 'trades' : null);
  const inWallet = (children: ReactNode) =>
    status ? (
      <WalletProvider chainId={status.chainId ?? APP_CHAIN_ID} scope="activity">
        {children}
      </WalletProvider>
    ) : (
      children
    );
  const desktop = useAppProduct() === 'desktop';
  if (!view && trading.state === 'unread') return <TradingUnread title={t('Activity')} onRetry={askAgain} />;
  if (desktop && !view)
    return (
      <AppFrame>
        {inWallet(
          venue.mode === 'checking' ? (
            <DeskReading mode={venue} />
          ) : status ? (
            <VenueList key={scope} search={search} status={status} />
          ) : (
            <ActivityList key={scope} search={search} status={null} />
          ),
        )}
      </AppFrame>
    );
  return (
    <AppFrame>
      <div data-testid="if-money">
        <Grid key={scope}>
          {inWallet(
            view ? (
              <ActivityView view={view} search={search} status={status} />
            ) : venue.mode === 'checking' ? (
              <Reading mode={venue} />
            ) : status ? (
              <VenueList search={search} status={status} />
            ) : (
              <ActivityList search={search} status={null} />
            ),
          )}
        </Grid>
      </div>
    </AppFrame>
  );
}

function Reading({ mode }: { mode: VenueMode }) {
  const { t } = activityPageCopy.useCopy();
  return (
    <>
      <PageHead title={t('Activity')} words={t('Words')} lede={t('Lede')} />
      <section className="app-c8 app-panel" aria-label={t('All activity')}>
        <div className="app-panel__head">
          <h2 className="app-head">{t('All activity')}</h2>
        </div>
        <VenueReconnecting mode={mode} />
        <Skel rows={8} label={t('Reading')} />
      </section>
    </>
  );
}

function DeskReading({ mode }: { mode: VenueMode }) {
  const { t } = activityPageCopy.useCopy();
  return (
    <Workspace label={t('Activity')} testId="if-money">
      <Pane title={t('Activity')} level={1} sub={t('Lede')}>
        <VenueReconnecting mode={mode} />
        <Skel rows={12} label={t('Reading')} />
      </Pane>
    </Workspace>
  );
}

/** A spending account that waits for verification isn't open yet, so nothing of it went unread. */
const wentUnread = (part: Part): boolean =>
  part.state === 'unread' ||
  (part.state === 'read' && part.missing === true) ||
  (part.state === 'refused' && classifyRefusal(part.code) !== 'verify');

type Page = {
  search: string;
  filters: ActivityFilters;
  onFilters: (next: ActivityFilters) => void;
  returning: ActivityVisit | null;
  remember: (visit: ActivityVisit) => void;
};

function VenueList({ search, status }: { search: string; status: VenueUp }) {
  const owner = useTradingAddress();
  const source = JSON.stringify([status.chainId, status.test, owner]);
  return <ActivityList key={source} search={search} status={status} source={source} />;
}

function ActivityList({ search, status, source = 'ledger' }: { search: string; status: VenueUp | null; source?: string }) {
  const { api } = useSession();
  const desktop = useAppProduct() === 'desktop';
  const scope = JSON.stringify([useActivityScope(), source, search]);
  const [returning] = useState(() => (desktop ? previousActivity(api, scope) : null));
  const [filters, onFilters] = useState<ActivityFilters>(returning?.filters ?? NO_FILTERS);
  const page = { search, filters, onFilters, returning, remember: (visit: ActivityVisit) => rememberActivity(api, scope, visit) };
  return status ? <VenueActivity {...page} status={status} /> : <LedgerActivity {...page} />;
}

function VenueActivity({ search, filters, onFilters, status, ...visit }: Page & { status: VenueUp }) {
  const { t } = activityPageCopy.useCopy();
  const { t: bank } = moneyCopy.useCopy();
  const { api, userId } = useSession();
  const { saved, onNote } = useSavedNotes();
  const reading = useActivityReading({ status, chainId: status.chainId ?? APP_CHAIN_ID, filters });
  const kept = useResource((signal) => api.call(BANK_ACTIVITY_NOTES, {}, { signal }), `activity-notes:${userId}`);
  const read = kept.resource.status === 'ready' ? kept.resource.data.notes : null;
  const notes = useMemo(() => {
    const all = new Map<string, string>();
    for (const note of read ?? []) if (note.text) all.set(note.id, note.text);
    for (const { entry } of reading.lines) if (entry?.note) all.set(entry.id, entry.note);
    for (const [id, text] of saved) all.set(id, text);
    return all;
  }, [read, reading.lines, saved]);
  const { owner, lines, venueOrders, asked } = reading;
  const entries = useMemo(
    () => sourceEntries(lines, { owner, orders: venueOrders, notes, t, bank }),
    [lines, owner, venueOrders, notes, t, bank],
  );
  const is = (state: string) => asked.some((part) => part.state === state);
  const { wallet } = reading.parts;
  const refused = asked.flatMap((part) => (part.state === 'refused' ? [part] : []))[0] ?? null;
  const board: BoardRead = {
    entries,
    state: is('reading')
      ? 'reading'
      : refused !== null && entries.length === 0
        ? { refused }
        : is('read') || !is('unread')
          ? 'ready'
          : 'unread',
    refused,
    unread: (['wallet', 'venue', 'partner'] as const).filter((id) => wentUnread(reading.parts[id])).map((id) => PLACE[id]),
    unreadNetworks: (wallet.state === 'read' && wallet.failed) || [],
    elsewhere: (wallet.state === 'read' && wallet.elsewhere) || [],
    covered: (wallet.state === 'read' && wallet.covered) || [],
    part: is('unread') || asked.some((part) => part.state === 'read' && part.missing === true),
    retry: reading.retry,
    feed: reading.bank.status === 'ready' && reading.parts.partner.state === 'read' ? reading.bank.data : null,
    asOf: reading.asOf,
    narrowed: filters.accountId !== '' || filters.year !== '',
    connect: owner === null,
  };
  return (
    <ActivityBoard
      {...visit}
      search={search}
      read={board}
      filters={filters}
      onFilters={onFilters}
      bySource
      test={status.test}
      unit="USDC"
      onNote={onNote}
      csv={(rows) => {
        const named = new Map(rows.flatMap((entry) => (entry.line ? [[entry.line, entry] as const] : [])));
        const chosen = [...named.keys()];
        return {
          count: sourceCsvCount(chosen),
          make: () =>
            sourceCsv(
              chosen,
              (line) => named.get(line)!.title,
              (line) => named.get(line)!.status,
            ),
        };
      }}
    />
  );
}

function LedgerActivity({ search, filters, onFilters, ...visit }: Page) {
  const { t } = activityPageCopy.useCopy();
  const { t: bank } = moneyCopy.useCopy();
  const { saved, onNote } = useSavedNotes();
  const address = useDebouncedValue(filters.address, 400);
  const asked = { ...filters, address };
  const activity = useActivity(serverOptions(asked));
  const feed = activity.status === 'ready' ? activity.data : null;
  const { entries, fees } = useMemo(() => {
    if (!feed) return { entries: [] as Entry[], fees: [] as Entry[] };
    const from = { t, bank };
    const own = (list: Entry[]) =>
      list.map((entry) => (saved.has(entry.group!.main.id) ? { ...entry, note: saved.get(entry.group!.main.id)! } : entry));
    return {
      entries: own(ledgerEntries(groupActivityPages(feed.items, feed.pageStarts, filters.sort).groups, from)),
      fees: own(ledgerEntries(lineGroups(feed.items, 'fees'), from)),
    };
  }, [feed, filters.sort, saved, t, bank]);
  const [asOf, setAsOf] = useState<string | null>(null);
  useWhenSet(feed, () => setAsOf(new Date().toISOString()));
  const board: BoardRead = {
    entries,
    fees,
    state:
      activity.status === 'loading'
        ? 'reading'
        : activity.status === 'error'
          ? 'unread'
          : activity.status === 'refused'
            ? { refused: activity }
            : 'ready',
    unread: [],
    part: false,
    retry: activity.status === 'error' ? activity.retry : () => undefined,
    feed,
    asOf,
    narrowed: askedOfTheBank(asked) || filters.sort === 'asc',
    connect: false,
  };
  return (
    <ActivityBoard
      {...visit}
      search={search}
      read={board}
      filters={filters}
      onFilters={onFilters}
      bySource={false}
      test={false}
      unit="USDT"
      onNote={onNote}
      csv={(rows) => {
        const lines = new Map<string, ActivityItem>();
        for (const row of rows) for (const line of row.group?.lines ?? []) lines.set(line.id, line);
        const at = (line: ActivityItem) => Date.parse(line.postedAt);
        const sorted = [...lines.values()].sort((a, b) => (filters.sort === 'asc' ? at(a) - at(b) : at(b) - at(a)));
        return {
          count: sorted.length,
          make: () => activityCsv(sorted, (line) => titleOf(line, bank, (key) => bank(key === 'Sent to {handle}' ? 'Sent' : 'Received'))),
        };
      }}
    />
  );
}
