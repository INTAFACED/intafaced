import { createPortal } from 'react-dom';
import type { JournalTrade, TradeJournal } from '@intafaced/contracts/trade-journal-procedures';
import { ButtonLink } from '@intafaced/ui/lit';
import { Table, type Column } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../../shared/money';
import { trendOf } from '../screen/records/figures';
import { dates } from '../../../data';
import { journalCopy } from './journal-copy';
import { tradePrice } from './journal-model';
import { journalTradesCopy } from './journal-trades-copy';
import { deskName } from '../venue/desk-name';

type T = ReturnType<typeof journalTradesCopy.useCopy>['t'];
type Excursion = NonNullable<JournalTrade['excursion']['mae']>;

export function tradeFromPath(path: string): string | null {
  return new URL(path, 'http://journal.invalid').searchParams.get('trade');
}

const href = (tradeId: string) => `/trade/journal?trade=${encodeURIComponent(tradeId)}`;

const inAsset = (value: string, asset: string) => `${displayAmount(value, 2)} ${asset}`;

const figure = (value: string) => displayAmount(value);

const figure2 = (value: string) => displayAmount(value, 2);

const when = (iso: string) => dates.stamp(iso, undefined, Date.now(), true);

export function JournalTrades({
  journal,
  picked,
  side = null,
  wide = false,
}: {
  journal: TradeJournal;
  picked: string | null;
  side?: HTMLElement | null;
  wide?: boolean;
}) {
  const { t } = journalTradesCopy.useCopy();
  const trade = picked ? (journal.trades.find((x) => x.tradeId === picked) ?? null) : null;
  const detail = trade ? <TradeDetail trade={trade} journal={journal} t={t} /> : null;
  return (
    <section className="lt-stack" aria-label={t('Journal caption')} data-testid="journal-trades">
      <Summary journal={journal} t={t} />
      {side && detail ? createPortal(<div className="rec-picked">{detail}</div>, side) : detail}
      <Trades journal={journal} picked={trade?.tradeId ?? null} t={t} wide={wide} />
    </section>
  );
}

function Summary({ journal, t }: { journal: TradeJournal; t: T }) {
  const { totals } = journal;
  return (
    <p data-testid="journal-summary" className="lt-muted">
      {t('Journal summary', { count: String(totals.count), net: displayAmount(totals.netPnl, 2) })}
      {totals.netUnknown > 0 ? ` ${t('Journal summary unknown', { count: String(totals.netUnknown) })}` : ''}{' '}
    </p>
  );
}

function Trades({ journal, picked, t, wide }: { journal: TradeJournal; picked: string | null; t: T; wide: boolean }) {
  const parts: Column<JournalTrade>[] = [
    {
      key: 'realised',
      label: t('Journal realised column'),
      align: 'end',
      cell: (r) => (r.realisedPnl === null ? t('Journal not reported') : figure2(r.realisedPnl)),
      cellMarks: () => ({ 'data-cell': 'realised' }),
    },
    {
      key: 'venue-fee',
      label: t('Journal venue fee'),
      align: 'end',
      cell: (r) => figure2(r.venueFees),
      cellMarks: () => ({ 'data-cell': 'venue-fee' }),
    },
    {
      key: 'builder-fee',
      label: t('Journal builder fee'),
      align: 'end',
      cell: (r) => figure2(r.builderFees),
      cellMarks: () => ({ 'data-cell': 'builder-fee' }),
    },
    {
      key: 'funding',
      label: t('Journal funding column'),
      align: 'end',
      cell: (r) => (r.funding === null ? t('Journal funding unknown') : figure2(r.funding)),
      cellMarks: () => ({ 'data-cell': 'funding' }),
    },
    {
      key: 'net',
      label: t('Journal net'),
      align: 'end',
      cell: (r) => <strong>{r.netPnl === null ? t('Journal not reported') : inAsset(r.netPnl, r.feeAsset)}</strong>,
      cellMarks: (r) => ({ 'data-cell': 'net', 'data-trend': trendOf(r.netPnl) }),
    },
  ];
  const columns: Column<JournalTrade>[] = [
    { key: 'market', label: t('Journal market'), cell: (r) => deskName(r.symbol) },
    { key: 'side', label: t('Journal side'), cell: (r) => (r.side === 'long' ? t('Journal long') : t('Journal short')) },
    { key: 'closed', label: t('Journal closed'), cell: (r) => when(r.closedAt) },
    {
      key: 'entry',
      label: t('Journal entry'),
      align: 'end',
      cell: (r) => figure(tradePrice(r.entryPrice, r)),
      cellMarks: () => ({ 'data-cell': 'entry' }),
    },
    {
      key: 'exit',
      label: t('Journal exit'),
      align: 'end',
      cell: (r) => figure(tradePrice(r.exitPrice, r)),
      cellMarks: () => ({ 'data-cell': 'exit' }),
    },
    { key: 'size', label: t('Journal size'), align: 'end', cell: (r) => figure(r.size), cellMarks: () => ({ 'data-cell': 'size' }) },
    {
      key: 'net',
      label: t('Journal net'),
      align: 'end',
      cell: (r) => (
        <span className="lt-stack-tight">
          <strong data-cell="net">{r.netPnl === null ? t('Journal not reported') : inAsset(r.netPnl, r.feeAsset)}</strong>
          <span className="lt-hint">
            {t('Journal realised column')}{' '}
            <span data-cell="realised">{r.realisedPnl === null ? t('Journal not reported') : inAsset(r.realisedPnl, r.feeAsset)}</span>
            {' · '}
            {t('Journal venue fee')} <span data-cell="venue-fee">{inAsset(r.venueFees, r.feeAsset)}</span>
            {' · '}
            {t('Journal builder fee')} <span data-cell="builder-fee">{inAsset(r.builderFees, r.feeAsset)}</span>
            {' · '}
            {t('Journal funding column')}{' '}
            <span data-cell="funding">{r.funding === null ? t('Journal funding unknown') : inAsset(r.funding, r.feeAsset)}</span>
          </span>
        </span>
      ),
    },
  ];
  return (
    <Table
      caption={t('Journal caption')}
      columns={wide ? [...columns.slice(0, -1), ...parts] : columns}
      rows={journal.trades}
      rowKey={(r) => r.tradeId}
      rowHref={(r) => href(r.tradeId)}
      selected={picked ?? undefined}
      rowMarks={(r) => ({
        'data-testid': 'journal-row',
        'data-trade': r.tradeId,
        'data-symbol': r.symbol,
        'data-side': r.side,
        'data-source': r.source,
        'data-stored-at': r.storedAt,
      })}
    />
  );
}

function Line({ part, cell, label, children }: { part: string; cell?: string; label: string; children: React.ReactNode }) {
  return (
    <div className="lt-row" data-part={part}>
      <dt>{label}</dt>
      <dd data-cell={cell}>
        <bdi dir="ltr">{children}</bdi>
      </dd>
    </div>
  );
}

function ExcursionLine({ part, label, value, t }: { part: string; label: string; value: Excursion; t: T }) {
  return (
    <div
      className="lt-row"
      data-part={part}
      data-price={value.price}
      data-per-unit={value.perUnit}
      data-usd={value.usd}
      data-pct={value.pct}
    >
      <dt>{label}</dt>
      <dd>
        <bdi dir="ltr">
          {t('Journal excursion figures', {
            price: figure(value.price),
            perUnit: figure(value.perUnit),
            usd: displayAmount(value.usd, 2),
            pct: value.pct,
          })}
        </bdi>
      </dd>
    </div>
  );
}

function TradeDetail({ trade, journal, t }: { trade: JournalTrade; journal: TradeJournal; t: T }) {
  const a = trade.feeAsset;
  const replay = journalCopy.useCopy().t;
  return (
    <section
      data-testid="journal-trade"
      data-trade={trade.tradeId}
      data-source={trade.source}
      className="lt-stack"
      aria-label={t('Journal trade')}
    >
      <h3 className="lt-heading">
        {t('Journal trade title', {
          side: trade.side === 'long' ? t('Journal long') : t('Journal short'),
          symbol: deskName(trade.symbol),
        })}{' '}
      </h3>
      <div className="lt-row">
        <ButtonLink size="sm" href={`/trade/journal?replay=${encodeURIComponent(trade.tradeId)}`} data-testid="journal-replay">
          {replay('replayThis')}
        </ButtonLink>
      </div>
      <p data-testid="journal-source" data-stored-at={trade.storedAt} className="lt-muted">
        {trade.source === 'record'
          ? t('Journal from record', { time: when(trade.storedAt) })
          : t('Journal from venue', { venue: journal.venue.name, time: when(trade.storedAt) })}
      </p>
      <p className="lt-muted">{t('Journal times', { opened: when(trade.openedAt), closed: when(trade.closedAt) })}</p>

      <dl data-testid="journal-result" className="lt-stack-tight">
        <Line part="realised" label={t('Journal realised')}>
          {trade.realisedPnl === null ? t('Journal not reported') : inAsset(trade.realisedPnl, a)}
        </Line>
        <Line part="venue-fee" label={t('Journal venue fee')}>
          {inAsset(trade.venueFees, a)}
        </Line>
        <Line part="builder-fee" label={t('Journal builder fee')}>
          {inAsset(trade.builderFees, a)}
        </Line>
        <Line
          part="funding"
          label={
            trade.fundingPayments === null ? t('Journal funding column') : t('Journal funding', { count: String(trade.fundingPayments) })
          }
        >
          {trade.funding === null ? t('Journal funding unknown') : inAsset(trade.funding, a)}
        </Line>
        <Line part="net" label={t('Journal net')}>
          {trade.netPnl === null ? t('Journal not reported') : inAsset(trade.netPnl, a)}
        </Line>
      </dl>

      <dl data-testid="journal-prices" className="lt-stack-tight">
        <Line part="entry" label={t('Journal entry average')}>
          {figure(tradePrice(trade.entryPrice, trade))}
        </Line>
        <Line part="exit" label={t('Journal exit average')}>
          {figure(tradePrice(trade.exitPrice, trade))}
        </Line>
        <Line part="size" label={t('Journal largest size')}>
          {figure(trade.size)}
        </Line>
      </dl>

      <ol aria-label={t('Journal fills caption')} className="lt-stack-tight">
        {trade.fills.map((f) => (
          <li
            key={`${f.fillId}:${f.opening ? 'open' : 'close'}`}
            data-testid="journal-fill"
            data-fill={f.fillId}
            data-at={f.filledAt}
            className="lt-stack-tight"
          >
            <p className="lt-muted">
              {when(f.filledAt)} · {f.side === 'buy' ? t('Journal buy') : t('Journal sell')} ·{' '}
              <span data-cell="part" data-opening={String(f.opening)} data-split={String(f.split)}>
                {f.opening ? t('Journal fill opens') : t('Journal fill closes')}
                {f.split ? ` · ${t('Journal fill split')}` : ''}
              </span>
            </p>
            <dl className="lt-stack-tight">
              <Line part="price" cell="price" label={t('Journal fill price')}>
                {figure(f.price)}
              </Line>
              <Line part="size" cell="size" label={t('Journal size')}>
                {figure(f.amount)}
              </Line>
              <Line part="venue-fee" cell="venue-fee" label={t('Journal fill fee')}>
                {inAsset(f.venueFee, f.feeAsset)}
              </Line>
              <Line part="builder-fee" cell="builder-fee" label={t('Journal fill builder fee')}>
                {inAsset(f.builderFee, f.feeAsset)}
              </Line>
            </dl>
          </li>
        ))}
      </ol>

      <dl data-testid="journal-excursion" data-complete={String(trade.excursion.complete)} className="lt-stack-tight">
        <p className="lt-hint">{t('Journal excursion rule')}</p>
        {trade.excursion.mae && trade.excursion.mfe ? (
          <>
            <ExcursionLine part="mae" label={t('Journal mae')} value={trade.excursion.mae} t={t} />
            <ExcursionLine part="mfe" label={t('Journal mfe')} value={trade.excursion.mfe} t={t} />
          </>
        ) : (
          <>
            <Line part="mae" label={t('Journal mae')}>
              {t('Journal incomplete')}
            </Line>
            <Line part="mfe" label={t('Journal mfe')}>
              {t('Journal incomplete')}
            </Line>
            <p className="lt-hint">{t('Journal incomplete why')}</p>
          </>
        )}
      </dl>

      <dl data-testid="journal-r" className="lt-stack-tight">
        <Line part="stop" label={t('Journal stop')}>
          {trade.plannedStop === null ? t('Journal no stop') : figure(trade.plannedStop)}
        </Line>
        {trade.rMissing === 'no_stop_when_opened' ? (
          <Line part="r" label={t('Journal r')}>
            {t('Journal no r')}
          </Line>
        ) : (
          <>
            <Line part="risk" label={t('Journal one r')}>
              {trade.risk === null ? t('Journal not reported') : inAsset(trade.risk, a)}
            </Line>
            <Line part="r" label={t('Journal r')}>
              {trade.rMissing === 'stop_at_entry'
                ? t('Journal r stop at entry')
                : trade.rMultiple === null
                  ? t('Journal not reported')
                  : `${trade.rMultiple}R`}
            </Line>
          </>
        )}
        <p className="lt-hint">{t('Journal r rule')}</p>
      </dl>
    </section>
  );
}
