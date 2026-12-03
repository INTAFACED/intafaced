import { useMemo, useState } from 'react';
import { EmptyState, Segmented, StateBlock, Tag, formatAsOf } from '@intafaced/ui/lit';
import { ListSelect, Table, sortRows, type Column, type SortState, type SortType } from '@intafaced/ui/lit/templates';
import { UNKNOWN, fmtAmount, type Loadable } from '../rooms/ui';
import type { ListedMarket, OptionsPolicy } from '../rooms/api';
import { Freshness, Refusal } from '../rooms/RoomNotices';
import { asOfOf, useNow } from '../rooms/read';
import { optionsCopy } from './copy';
import { policyGaps, timeLeft } from './model';
import { RefusedRegion, useFigure } from './shared';

const ALL = 'all';

export const isComplete = (m: ListedMarket): boolean => Boolean(m.optionType && m.strike && m.expiryDatetime && m.contractSize);
export const isOpen = (m: ListedMarket): boolean => m.orderable && m.active && m.sessionOpen;
const expiryDay = (m: ListedMarket) => (m.expiryDatetime ? m.expiryDatetime.slice(0, 10) : null);

const CHAIN_SORTING: readonly { id: string; value: (m: ListedMarket) => string | null; sortType: SortType }[] = [
  { id: 'symbol', value: (m) => m.symbol, sortType: 'text' },
  { id: 'right', value: (m) => m.optionType ?? null, sortType: 'text' },
  { id: 'strike', value: (m) => m.strike ?? null, sortType: 'decimal' },
  { id: 'expiry', value: (m) => m.expiryDatetime ?? null, sortType: 'text' },
];

function Filter({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<[string, string]>;
  onChange: (v: string) => void;
}) {
  return (
    <ListSelect
      label={label}
      size="sm"
      value={value}
      options={options.map(([v, text]) => ({ value: v, label: text }))}
      onChange={onChange}
    />
  );
}

export function ChainTab({
  markets,
  policy,
  selected,
  onSelect,
}: {
  markets: Loadable<ListedMarket[]>;
  policy: Loadable<OptionsPolicy>;
  selected: string | null;
  onSelect: (symbol: string) => void;
}) {
  const { t } = optionsCopy.useCopy();
  const figure = useFigure();
  const now = useNow(30_000);
  const [underlying, setUnderlying] = useState(ALL);
  const [expiry, setExpiry] = useState(ALL);
  const [right, setRight] = useState(ALL);
  const [sort, setSort] = useState<SortState | null>({ columnId: 'strike', direction: 'asc' });

  const all = markets.status === 'ready' ? markets.data : [];
  const underlyings = useMemo(() => [...new Set(all.map((m) => m.base))].sort(), [all]);
  const expiries = useMemo(() => [...new Set(all.map(expiryDay).filter((d): d is string => d !== null))].sort(), [all]);

  const columns: Column<ListedMarket>[] = [
    {
      key: 'symbol',
      label: t('Contract'),
      ltr: true,
      sortType: 'text',
      cell: (m) => <span className="font-mono">{m.symbol}</span>,
    },
    {
      key: 'right',
      label: t('Call or put'),
      sortType: 'text',
      cell: (m) => (m.optionType ? <Tag tone="neutral">{m.optionType === 'call' ? t('Call') : t('Put')}</Tag> : UNKNOWN),
    },
    {
      key: 'strike',
      label: t('Strike'),
      align: 'end',
      sortType: 'decimal',
      cell: (m) => (m.strike ? figure(fmtAmount(m.strike, { places: 8 }), m.paper) : UNKNOWN),
    },
    {
      key: 'expiry',
      label: t('Expires'),
      sortType: 'text',
      cell: (m) => {
        if (!m.expiryDatetime) return UNKNOWN;
        const left = timeLeft(m.expiryDatetime, now);
        return (
          <span>
            {formatAsOf(Date.parse(m.expiryDatetime), { now })}{' '}
            <span className="lt-muted">{left ? t('in {time}', { time: left }) : t('Expired')}</span>
          </span>
        );
      },
    },
    {
      key: 'size',
      label: t('Contract size'),
      align: 'end',
      cell: (m) => (m.contractSize ? figure(fmtAmount(m.contractSize, { places: 8 }), m.paper) : UNKNOWN),
    },
    { key: 'settle', label: t('Settles in'), cell: (m) => m.settle ?? UNKNOWN },
    {
      key: 'status',
      label: t('Status'),
      cell: (m) => (
        <span className="inline-flex flex-wrap gap-1 whitespace-nowrap">
          <Tag tone="neutral">{m.paper ? t('Paper') : t('Live')}</Tag>
          {!isComplete(m) ? (
            <Tag tone="warn">{t('Terms incomplete')}</Tag>
          ) : (
            <Tag tone={isOpen(m) ? 'accent' : 'neutral'}>{isOpen(m) ? t('Open') : t('Closed')}</Tag>
          )}
        </span>
      ),
    },
    ...(['Bid', 'Ask', 'IV', 'Delta'] as const).map((name): Column<ListedMarket> => ({
      key: name.toLowerCase(),
      label: t(name),
      align: 'end',
      cell: () => UNKNOWN,
    })),
  ];

  const rows = all.filter(
    (m) =>
      (underlying === ALL || m.base === underlying) &&
      (expiry === ALL || expiryDay(m) === expiry) &&
      (right === ALL || m.optionType === right),
  );
  const sorted = sortRows(rows, CHAIN_SORTING, sort);

  const gaps = policy.status === 'ready' ? policyGaps(policy.data) : [];
  const gapWords = gaps.map((g) => (g === 'settlement' ? t('Blocker settlement') : t('Blocker fixing')));
  const none =
    markets.status === 'ready' && all.length === 0 ? (
      <EmptyState
        title={t('No option contract is listed')}
        body={policy.status === 'ready' ? [...gapWords, t('Blocker terms')].join(' ') : t('Blocker generic')}
      />
    ) : (
      <EmptyState title={t('No contract matches')} body={t('Clear a filter')} />
    );

  if (markets.status === 'refused') return <RefusedRegion code={markets.code} />;

  return (
    <div className="lt-stack">
      <div className="lt-toolbar">
        <Filter
          label={t('Underlying')}
          value={underlying}
          options={[[ALL, t('All underlyings')], ...underlyings.map((u): [string, string] => [u, u])]}
          onChange={setUnderlying}
        />
        <Filter
          label={t('Expiry')}
          value={expiry}
          options={[[ALL, t('All expiries')], ...expiries.map((d): [string, string] => [d, d])]}
          onChange={setExpiry}
        />
        <Segmented
          label={t('Call or put')}
          value={right}
          onChange={setRight}
          options={[
            { value: ALL, label: t('Both') },
            { value: 'call', label: t('Calls') },
            { value: 'put', label: t('Puts') },
          ]}
        />
        <span className="ml-auto">
          <Freshness asOf={asOfOf(markets)} now={now} />
        </span>
      </div>
      <p className="lt-hint">{t('No quote feed hint')}</p>
      {all.length > 0 && gapWords.length > 0 ? <p className="lt-hint">{[t('Live options closed'), ...gapWords].join(' ')}</p> : null}
      {markets.status === 'loading' || markets.status === 'empty' ? (
        <StateBlock kind="loading" rows={3} />
      ) : markets.status === 'error' ? (
        <Refusal words={{ title: t('Could not load contracts'), body: t('Try again reason') }} onRetry={markets.retry} size="inline" />
      ) : sorted.length === 0 ? (
        none
      ) : (
        <Table
          caption={t('Option contracts')}
          dense
          scroll
          columns={columns}
          rows={sorted}
          rowKey={(m) => m.symbol}
          sort={sort}
          onSort={setSort}
          selected={selected ?? undefined}
          onSelect={onSelect}
        />
      )}
    </div>
  );
}
