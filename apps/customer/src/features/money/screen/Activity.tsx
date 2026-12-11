// app-room: /money/activity (the APP design system, packages/ui/src/app)
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useRestart } from '../../../shared/chart-binding';
import { useWhenSet } from '../../../shared/outside';
import { useDebouncedValue } from '../../../shared/use-debounced';
import {
  assetFromSearch,
  fillFromSearch,
  groupActivityPages,
  groupInAsset,
  inTab,
  isLedgerTab,
  isLineTab,
  lineGroups,
  ledgerEmpty,
  tabFromSearch,
  tabHref,
  titleOf,
  type Money,
  TABS,
  type ActivityGroup,
  type LedgerTab,
  type Tab,
} from './activity-view';
import { OrdersPanel, TradesPanel } from './TradeTabs';
import { moneyCopy } from './copy';
import { ChooseField, Icon, Key, PLine, PageHead, Pick, Skel, TextField, type IconName } from '@intafaced/ui/app';
import {
  ActivityFrame,
  AmountText,
  AppFrame,
  ChipTabs,
  KindMark,
  RemoveFilter,
  Side,
  SidePanel,
  StateNote,
  TickLine,
} from './activity-app';
import {
  fmtAmount,
  isHiddenPath,
  navigate,
  quotePlaces,
  refusalCopy,
  useActivity,
  type ActivityFeed,
  type ActivityKind,
  type Loadable,
} from './deps';
import { buyHref } from './links';
import { detailHref } from './activity-detail';
import {
  ADDRESS_MAX,
  ADDRESS_MIN,
  askedOfTheBank,
  groupMatches,
  hasFilters,
  LINE_TYPES,
  NO_FILTERS,
  rangeProblem,
  serverOptions,
  type ActivityFilters,
} from './activity-filter';
import { useNamedAccounts } from './portfolio-source';
import { activityCsv, csvFileName } from './activity-csv';
import { StatementPanel } from './StatementPanel';
import { PeriodTotals } from './PeriodTotals';
import { DormancyNotice } from './DormancyNotice';
import { TaxEffects } from './TaxEffects';
import { stamp } from '../../../shared/time';
import { currentPreferences, usePreferences } from '../../../shared/preferences';
import { useVenueMode } from '../../trade';
import { SourceActivity } from './SourceActivity';
import { VENUE_ACCOUNT, WALLET_ACCOUNT } from './activity-sources';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

const ICON: Record<ActivityKind, IconName> = {
  deposit: 'deposit',
  welcome_funds: 'receive',
  transfer_in: 'receive',
  transfer_out: 'send',
  trade: 'trade',
  convert: 'trade',
  fee: 'money',
  payment: 'pay',
  withdrawal: 'withdraw',
  space_move: 'arrow',
  earn: 'money',
  staking: 'lock',
  reward: 'receive',
  order_hold: 'clock',
  order_release: 'check',
  other: 'money',
};

const WANT_ROWS = 10;
const AUTO_PAGES = 4;

const TAB_LABEL: Record<Tab, 'All' | 'Deposits' | 'Transfers' | 'Trades' | 'Orders' | 'Fees' | 'Entries'> = {
  trades: 'Trades',
  orders: 'Orders',
  all: 'All',
  deposits: 'Deposits',
  transfers: 'Transfers',
  fees: 'Fees',
  ledger: 'Entries',
};
const TAB_EMPTY: Record<Exclude<LedgerTab, 'all'>, 'No deposits yet' | 'No transfers yet' | 'No fees yet' | 'No entries yet'> = {
  deposits: 'No deposits yet',
  transfers: 'No transfers yet',
  fees: 'No fees yet',
  ledger: 'No entries yet',
};
const TAB_LATEST: Record<
  Exclude<LedgerTab, 'all'>,
  'No deposits in the latest items' | 'No transfers in the latest items' | 'No fees in the latest items' | 'No entries in the latest items'
> = {
  deposits: 'No deposits in the latest items',
  transfers: 'No transfers in the latest items',
  fees: 'No fees in the latest items',
  ledger: 'No entries in the latest items',
};

function groupTitle(group: ActivityGroup, copy: Copy): string {
  const { t } = copy;
  return group.kind === 'cancelled' ? t('Order cancelled · nothing spent') : titleOf(group.main, t, (key, handle) => t(key, { handle }));
}

const LINE_TYPE_WORD = {
  trade: 'Line type trade',
  deposit: 'Line type deposit',
  withdrawal: 'Line type withdrawal',
  convert: 'Line type convert',
  transfer: 'Line type transfer',
  other: 'Line type other',
} as const;

function FilterBar({
  filters,
  onChange,
  copy,
  bySource = false,
}: {
  filters: ActivityFilters;
  onChange: (next: ActivityFilters) => void;
  copy: Copy;
  bySource?: boolean;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const [open, setOpen] = useState(false);
  const problem = rangeProblem(filters, timeZone);
  const accounts = useNamedAccounts();
  const thisYear = new Date().getUTCFullYear();
  const years = Array.from({ length: 6 }, (_, back) => thisYear - back);
  return (
    <form className="app-actfilters" role="search" aria-label={t('Search activity')} onSubmit={(event) => event.preventDefault()}>
      <div className="app-filters">
        <div className="app-actsearch">
          <TextField
            label={t('Search activity')}
            type="search"
            value={filters.q}
            placeholder={t('Search activity hint')}
            autoComplete="off"
            onChange={(event) => onChange({ ...filters, q: event.target.value })}
          />
        </div>
        <div className="app-only-p">
          <Pick icon="filter" value={t('Filters')} onPress={() => setOpen((was) => !was)} />
        </div>
      </div>
      <div className={open ? 'app-filters' : 'app-filters app-only-l'}>
        <ChooseField
          label={t('Money in or out')}
          value={filters.dir}
          options={[
            { value: 'all', label: t('All') },
            { value: 'in', label: t('Money in') },
            { value: 'out', label: t('Money out') },
          ]}
          onChange={(value) => onChange({ ...filters, dir: value as ActivityFilters['dir'] })}
        />
        <TextField
          label={t('From date')}
          type="date"
          value={filters.from}
          onChange={(event) => onChange({ ...filters, from: event.target.value })}
        />
        <TextField
          label={t('To date')}
          type="date"
          value={filters.to}
          onChange={(event) => onChange({ ...filters, to: event.target.value })}
        />
        <ChooseField
          label={t('Order')}
          value={filters.sort}
          options={[
            { value: 'desc', label: t('Newest first') },
            { value: 'asc', label: t('Oldest first') },
          ]}
          onChange={(value) => onChange({ ...filters, sort: value as ActivityFilters['sort'] })}
        />
        {bySource ? (
          <ChooseField
            label={t('Type')}
            value={filters.type}
            options={[{ value: '', label: t('Any type') }, ...LINE_TYPES.map((type) => ({ value: type, label: t(LINE_TYPE_WORD[type]) }))]}
            onChange={(value) => onChange({ ...filters, type: value as ActivityFilters['type'] })}
          />
        ) : null}
        {bySource ? (
          <ChooseField
            label={t('Account')}
            value={filters.accountId}
            options={[
              { value: '', label: t('All accounts') },
              { value: WALLET_ACCOUNT, label: t('Account wallet') },
              { value: VENUE_ACCOUNT, label: t('Account venue') },
              { value: 'main', label: t('Account partner') },
              ...(accounts.status === 'ready' ? accounts.data.map((account) => ({ value: account.id, label: account.name })) : []),
            ]}
            onChange={(value) => onChange({ ...filters, accountId: value })}
          />
        ) : accounts.status === 'ready' && accounts.data.length > 0 ? (
          <ChooseField
            label={t('Account')}
            value={filters.accountId}
            options={[
              { value: '', label: t('All accounts') },
              { value: 'main', label: t('Main account') },
              ...accounts.data.map((account) => ({ value: account.id, label: account.name })),
            ]}
            onChange={(value) => onChange({ ...filters, accountId: value })}
          />
        ) : null}
        <ChooseField
          label={t('Year')}
          value={filters.year}
          options={[
            { value: '', label: t('Any year') },
            ...years.map((year) => ({ value: String(year), label: String(year) })),
            { value: 'tax-year', label: t('Tax year not set up'), disabled: true },
          ]}
          onChange={(value) => onChange({ ...filters, year: value })}
        />
        <TextField
          label={t('Withdrawal address')}
          type="search"
          value={filters.address}
          placeholder={t('Address hint', { min: ADDRESS_MIN })}
          autoComplete="off"
          spellCheck={false}
          maxLength={ADDRESS_MAX}
          onChange={(event) => onChange({ ...filters, address: event.target.value })}
        />
        <TickLine checked={filters.hasNote} onChange={(checked) => onChange({ ...filters, hasNote: checked })}>
          {t('Only lines with a note')}
        </TickLine>
        {hasFilters(filters) && (
          <Key variant="quiet" onClick={() => onChange(NO_FILTERS)}>
            {t('Clear filters')}
          </Key>
        )}
      </div>
      <PLine>{t('Tax year note')}</PLine>
      {filters.address.trim() !== '' && filters.address.trim().length < ADDRESS_MIN ? (
        <p className="app-pline" role="status">
          {t('Address too short', { min: ADDRESS_MIN })}
        </p>
      ) : null}
      {problem && (
        <p className="app-pline" role="alert">
          {problem === 'order' ? t('Date range order') : t('Date range invalid')}
        </p>
      )}
    </form>
  );
}

const EXPORT_MAX_PAGES = 100;
function ExportButton({ feed, rows, copy, sort }: { feed: ActivityFeed; rows: ActivityGroup[]; copy: Copy; sort: 'desc' | 'asc' }) {
  const { t } = copy;
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'nothing' | 'failed'>('idle');
  const [count, setCount] = useState(0);
  const pages = useRef(0);
  const latest = useRef({ feed, rows, sort });
  latest.current = { feed, rows, sort };

  function download() {
    const lines = latest.current.rows.flatMap((group) => group.lines);
    if (lines.length === 0) {
      setState('nothing');
      return;
    }
    const seen = new Set<string>();
    const unique = lines.filter((line) => (seen.has(line.id) ? false : (seen.add(line.id), true)));
    const asc = latest.current.sort === 'asc';
    unique.sort((a, b) => (asc ? Date.parse(a.postedAt) - Date.parse(b.postedAt) : Date.parse(b.postedAt) - Date.parse(a.postedAt)));
    try {
      const csv = activityCsv(unique, (line) => titleOf(line, t, (key) => t(key === 'Sent to {handle}' ? 'Sent' : 'Received')));
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = csvFileName(new Date());
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setCount(unique.length);
      setState('done');
    } catch {
      setState('failed');
    }
  }

  useWhenSet(state === 'loading' ? feed : null, (feed) => {
    if (feed.moreFailed) {
      setState('failed');
      return;
    }
    if (feed.loadingMore) return;
    if (feed.hasMore && pages.current < EXPORT_MAX_PAGES) {
      pages.current += 1;
      feed.loadMore();
      return;
    }
    if (feed.hasMore) {
      setState('failed');
      return;
    }
    download();
  });

  return (
    <div className="app-actexport">
      <div className="app-panelkeys">
        <Key
          variant="line"
          aria-disabled={state === 'loading' || undefined}
          onClick={() => {
            if (state === 'loading') return;
            pages.current = 0;
            setState('loading');
          }}
        >
          <Icon name="deposit" small />
          {t('Export CSV')}
        </Key>
        {state === 'loading' && (
          <Key variant="quiet" onClick={() => setState('idle')}>
            {t('Export cancel')}
          </Key>
        )}
      </div>
      <p className="app-pline app-pline--top" role="status" aria-live="polite">
        {state === 'loading'
          ? t('Exporting', { count: feed.items.length })
          : state === 'done'
            ? t('Export done', { count })
            : state === 'nothing'
              ? t('Export nothing')
              : state === 'failed'
                ? t('Export failed')
                : t('Export note')}
      </p>
    </div>
  );
}

function Row({ group, copy, hidden }: { group: ActivityGroup; copy: Copy; hidden: boolean }) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const item = group.main;
  const cancelled = group.kind === 'cancelled';
  const title = cancelled ? t('Order cancelled · nothing spent') : titleOf(item, t, (key, handle) => t(key, { handle }));
  const up = item.direction === 'in';
  const amount = fmtAmount(item.amount);
  const holding = item.kind === 'order_hold';
  const places = (money: { asset: string; amount: string }) => fmtAmount(money.amount, { places: quotePlaces(money.asset), fixed: true });
  const say = (money: Money, key: 'Fee {amount} {asset}' | 'Set aside {amount} {asset}' | 'Returned {amount} {asset}') =>
    t(key, { amount: places(money), asset: money.asset });
  let sub: string | null = item.spaceName ? t('In account {name}', { name: item.spaceName }) : null;
  if (group.kind === 'trade') {
    const { counter } = group;
    const parts = [
      counter
        ? t(
            counter.direction === 'out'
              ? counter.asset === 'USDT' || counter.asset === 'USDC'
                ? 'Paid {amount} {asset}'
                : 'Gave {amount} {asset}'
              : 'Got {amount} {asset}',
            { amount: places(counter), asset: counter.asset },
          )
        : null,
      ...group.notes.map((note) => say(note, note.direction === 'out' ? 'Set aside {amount} {asset}' : 'Returned {amount} {asset}')),
      ...group.fees.map((fee) => say(fee, 'Fee {amount} {asset}')),
    ].filter((part): part is string => part !== null);
    sub = parts.length > 0 ? parts.join(' · ') : null;
  }
  const fees = item.fees
    ? [
        item.fees.fee === null
          ? t('Fee not recorded')
          : ZERO.test(item.fees.fee)
            ? t('No fee')
            : t('Fee {amount} {asset}', { amount: fmtAmount(item.fees.fee), asset: item.asset }),
        item.fees.networkFee === null
          ? t('Network fee not known')
          : ZERO.test(item.fees.networkFee)
            ? t('No network fee')
            : t('Network fee {amount} {asset}', { amount: fmtAmount(item.fees.networkFee), asset: item.asset }),
      ].join(' · ')
    : null;
  return (
    <tr data-testid="money-act" data-kind={item.kind} data-ref={item.txId} data-source={item.heldAt ? 'partner' : undefined}>
      <td data-label={t('Activity')} className="app-table__l app-actwhat">
        <span className="app-table__mk">
          <KindMark icon={ICON[item.kind]} />
          <span className="app-table__two">
            <a data-testid="money-act__title" className="app-actlink" href={detailHref(group)}>
              {title}
            </a>
            {sub ? (
              <span data-testid="money-act__sub" className="app-label app-t2">
                {sub}
              </span>
            ) : null}
            {fees ? (
              <span data-testid="money-act__fees" className="app-label app-t2">
                {fees}
              </span>
            ) : null}
          </span>
        </span>
      </td>
      <td data-testid="money-act__time" data-label={t('Date')} className="app-table__l app-t2">
        <time dateTime={item.postedAt}>{stamp(item.postedAt, timeZone)}</time>
      </td>
      <td data-testid="money-act__amount" data-label={t('Amount')}>
        <AmountText
          value={cancelled ? `${amount} ${item.asset}` : `${up ? '+' : '−'}${amount} ${item.asset}`}
          hidden={hidden}
          gain={!holding && !cancelled && up}
          direction={item.direction}
        />
      </td>
      <td data-testid="money-act__status" data-label={t('Status')} className="app-t2">
        {holding ? (
          <span data-testid="money-act__hold">{t('Set aside')}</span>
        ) : (
          <span data-testid="money-act__done">{t('Completed')}</span>
        )}
      </td>
    </tr>
  );
}

const ZERO = /^0+(\.0+)?$/;

function SkeletonRows({ count, label }: { count: number; label: string }) {
  return (
    <div aria-busy="true" role="status" aria-label={label}>
      {Array.from({ length: count }, (_, index) => (
        <div data-testid="money-act-skeleton__row" key={index}>
          <Skel rows={1} label={label} />
        </div>
      ))}
    </div>
  );
}

function emptyAction(copy: Copy) {
  const { t } = copy;
  const buy = buyHref(null, null, false, currentPreferences().layoutMode === 'pro' ? 'pro' : 'simple');
  if (buy) return { label: t('Buy crypto'), href: buy };
  return isHiddenPath('/pay/receive') ? undefined : { label: t('Receive'), href: '/pay/receive' };
}

function Body({
  feed,
  tab,
  asset,
  copy,
  hidden,
  filters,
}: {
  feed: ActivityFeed;
  tab: LedgerTab;
  asset: string | null;
  copy: Copy;
  hidden: boolean;
  filters: ActivityFilters;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const groups = useMemo(
    () => (isLineTab(tab) ? lineGroups(feed.items, tab) : groupActivityPages(feed.items, feed.pageStarts, filters.sort).groups),
    [feed.items, feed.pageStarts, tab, filters.sort],
  );
  const filtered = hasFilters(filters) && rangeProblem(filters, timeZone) === null;
  const rows = groups.filter(
    (group) =>
      inTab(group.main, tab) &&
      (!asset || groupInAsset(group, asset)) &&
      (!filtered || groupMatches(group, filters, timeZone, groupTitle(group, copy))),
  );
  const pages = useRef(0);
  const everyLine = tab === 'all' || tab === 'ledger';

  const [narrowed, setNarrowed] = useState({ tab, asset, filters });
  if (narrowed.tab !== tab || narrowed.asset !== asset || narrowed.filters !== filters) {
    setNarrowed({ tab, asset, filters });
    pages.current = 0;
  }
  const lookedFor = useRef(0);
  useWhenSet(useRestart([tab, everyLine, asset, filtered, rows.length, feed]), (generation) => {
    if (lookedFor.current === generation) return;
    lookedFor.current = generation;
    if ((everyLine && !asset && !filtered) || !feed.hasMore || feed.loadingMore || feed.moreFailed) return;
    if (rows.length >= WANT_ROWS || pages.current >= AUTO_PAGES) return;
    pages.current += 1;
    feed.loadMore();
  });

  const searching =
    (!everyLine || asset !== null || filtered) && rows.length === 0 && feed.hasMore && pages.current < AUTO_PAGES && !feed.moreFailed;
  const more = feed.hasMore ? <MoreLine feed={feed} copy={copy} /> : null;
  if (rows.length === 0 && !searching && filtered) {
    return (
      <>
        <StateNote
          kind="empty"
          testId="money-state"
          title={t('No matches')}
          body={feed.hasMore ? t('No matches more body') : t('No matches body')}
        />
        {more}
      </>
    );
  }
  if (rows.length === 0 && !searching) {
    const why = ledgerEmpty(tab, asset, feed.hasMore);
    const block =
      why === 'more' ? (
        <StateNote
          kind="empty"
          testId="money-state"
          title={asset ? t('No {asset} activity in the latest items', { asset }) : t(TAB_LATEST[tab as Exclude<LedgerTab, 'all'>])}
          body={t('Load more to look further back')}
        />
      ) : why === 'asset' && asset ? (
        <StateNote
          kind="empty"
          testId="money-state"
          title={t('No {asset} activity', { asset })}
          body={t('No {asset} activity body', { asset })}
        />
      ) : (
        <StateNote
          kind="empty"
          testId="money-state"
          title={t(tab === 'all' ? 'No activity yet' : TAB_EMPTY[tab as Exclude<LedgerTab, 'all'>])}
          body={tab === 'all' ? t('No activity yet body') : t('Nothing of this kind yet body')}
          action={tab === 'all' ? emptyAction(copy) : undefined}
          lead={tab === 'all'}
        />
      );
    return (
      <>
        {block}
        {more}
      </>
    );
  }
  if (rows.length === 0) return <SkeletonRows count={4} label={t('Searching your history')} />;

  return (
    <>
      <Side>
        <PeriodTotals filters={filters} />
        <SidePanel title={t('Statements and exports')}>
          <ExportButton feed={feed} rows={rows} copy={copy} sort={filters.sort} />
          <StatementPanel />
        </SidePanel>
        <TaxEffects />
      </Side>
      <table data-testid="money-table" className="app-table app-acttable">
        <thead>
          <tr>
            <th scope="col" className="app-table__l">
              {t('Activity')}
            </th>
            <th scope="col" className="app-table__l">
              {t('Date')}
            </th>
            <th scope="col">{t('Amount')}</th>
            <th scope="col">{t('Status')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((group) => (
            <Row key={group.id} group={group} copy={copy} hidden={hidden} />
          ))}
        </tbody>
      </table>
      {more}
    </>
  );
}

function MoreLine({ feed, copy }: { feed: ActivityFeed; copy: Copy }) {
  const { t } = copy;
  return (
    <div data-testid="money-more" className={feed.moreFailed ? 'app-errline' : 'app-errline app-errline--center'}>
      {feed.moreFailed ? (
        <>
          <Icon name="alert" small />
          <span data-testid="money-more__note" className="app-grow">
            {t('Couldn’t load more')}
          </span>
        </>
      ) : null}
      <Key
        variant="quiet"
        aria-busy={feed.loadingMore || undefined}
        onClick={() => {
          if (!feed.loadingMore) feed.loadMore();
        }}
      >
        {feed.moreFailed ? t('Try again') : t('Load more')}
      </Key>
    </div>
  );
}

function Content({
  activity,
  tab,
  asset,
  copy,
  hidden,
  filters,
  asked,
}: {
  activity: Loadable<ActivityFeed>;
  tab: LedgerTab;
  asset: string | null;
  copy: Copy;
  hidden: boolean;
  filters: ActivityFilters;
  asked: boolean;
}) {
  const { t } = copy;
  switch (activity.status) {
    case 'loading':
      return <SkeletonRows count={8} label={t('Loading activity')} />;
    case 'error':
      return (
        <StateNote
          kind="error"
          testId="money-state"
          title={t('Couldn’t load your activity')}
          onRetry={activity.retry}
          retryLabel={t('Try again')}
        />
      );
    case 'refused': {
      const words = refusalCopy(activity.code);
      return (
        <StateNote kind="refused" testId="money-state" title={words.title} body={words.body} code={words.reference} action={words.action} />
      );
    }
    case 'empty':
      if (asked) return <StateNote kind="empty" testId="money-state" title={t('No matches')} body={t('No matches body')} />;
      return (
        <StateNote
          kind="empty"
          testId="money-state"
          title={t('No activity yet')}
          body={t('No activity yet body')}
          action={emptyAction(copy)}
          lead
        />
      );
    case 'ready':
      return <Body feed={activity.data} tab={tab} asset={asset} copy={copy} hidden={hidden} filters={filters} />;
  }
}

function LedgerTabs({
  tab,
  asset,
  copy,
  hidden,
  filters,
}: {
  tab: LedgerTab;
  asset: string | null;
  copy: Copy;
  hidden: boolean;
  filters: ActivityFilters;
}) {
  const address = useDebouncedValue(filters.address, 400);
  const asked = serverOptions({ ...filters, address });
  const activity = useActivity(asked);
  return (
    <Content
      activity={activity}
      tab={tab}
      asset={asset}
      copy={copy}
      hidden={hidden}
      filters={filters}
      asked={askedOfTheBank({ ...filters, address })}
    />
  );
}

export default function Activity({ search }: { search: string }) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { hideBalances, layoutMode } = usePreferences();
  const [filters, setFilters] = useState<ActivityFilters>(NO_FILTERS);
  const tab = tabFromSearch(search);
  const venue = useVenueMode();
  const bySource = venue.mode === 'on' && venue.status.available ? venue.status : null;
  const asset = tab === 'orders' ? null : assetFromSearch(search);
  const title = t(tab === 'all' ? 'All activity' : TAB_LABEL[tab]);
  const head: ReactNode = (
    <div className="app-acthead">
      <div className="app-actchips" data-testid="money-tabs">
        <ChipTabs
          items={TABS.map((id) => ({ value: id, label: t(TAB_LABEL[id]) }))}
          value={tab}
          onChange={(next) => navigate(tabHref(next, assetFromSearch(search)))}
          label={t('Activity filters')}
        />
      </div>
      {asset ? (
        <div className="app-filters">
          <RemoveFilter label={t('Remove {asset} filter', { asset })} onRemove={() => navigate(tabHref(tab))}>
            {asset}
          </RemoveFilter>
        </div>
      ) : null}
      {isLedgerTab(tab) ? (
        <FilterBar filters={filters} onChange={setFilters} copy={copy} bySource={tab === 'all' && bySource !== null} />
      ) : null}
    </div>
  );
  return (
    <AppFrame>
      <div data-testid="if-money" data-density={layoutMode === 'pro' ? 'pro' : undefined}>
        <div className="app-grid">
          <PageHead title={t('Activity')} words={t('Activity lede')} lede={t('Activity lede')} />
          <DormancyNotice />
          <section data-testid="money-card" className="app-c12" aria-label={t('Activity')}>
            {tab === 'all' && bySource ? (
              <SourceActivity status={bySource} filters={filters} asset={asset} hidden={hideBalances} head={head} title={title} />
            ) : (
              <ActivityFrame title={title} head={head}>
                {tab === 'trades' ? (
                  <TradesPanel asset={asset} fill={fillFromSearch(search)} />
                ) : tab === 'orders' ? (
                  <OrdersPanel />
                ) : isLedgerTab(tab) ? (
                  <LedgerTabs tab={tab} asset={asset} copy={copy} hidden={hideBalances} filters={filters} />
                ) : null}
              </ActivityFrame>
            )}
          </section>
        </div>
      </div>
    </AppFrame>
  );
}
