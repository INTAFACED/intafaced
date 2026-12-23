import { coinName } from '@intafaced/contracts/coin-name';
import { Button } from '@intafaced/ui/lit';
import { Table, type Column } from '@intafaced/ui/lit/templates';
import { fmtPrice, UNKNOWN } from '../../../../data';
import { displayAmount, parseAmount } from '../../../../shared/money';
import type { VenueFill } from '../../venue-api';
import { feeShown } from '../../venue/fee-rates';
import { useDeskTable, type DeskColumnKeys } from '../../venue/table-view';
import { deskName } from '../../venue/desk-name';
import { venueCopy } from '../../venue/venue-copy';
import { useEventTime, word } from '../../venue/venue-words';
import { takeCopy } from '../../take/take-copy';
import { useRowPick } from '../perps/panel-market';
import { useBalance, useDeskView } from './desk-view';
import { Explained } from './explained';
import { historyCopy } from './history-copy';
import { oneUnit, type HistoryTrade } from './history-model';
import { MoreRows, useRowsInSteps } from './history-steps';
import { futuresVenueCopy } from './venue-copy';
import { signedText } from './signed';

export function signOf(value: string | null): Record<string, string> {
  const n = value === null ? null : parseAmount(value);
  return n === null || n === 0n ? {} : { 'data-sign': n > 0n ? 'up' : 'down' };
}

const symbolOf = (row: { symbol: string }) => row.symbol;
const nameOf = (row: { symbol: string }) => deskName(row.symbol);
const tradeKey = (row: HistoryTrade) => `${row.symbol}:${row.closedAt}`;
const fillKey = (row: VenueFill) => row.fillId;

const TRADE_SORT: DeskColumnKeys<HistoryTrade> = {
  market: { type: 'text', value: symbolOf },
  closed: { type: 'text', value: (r) => r.closedAt },
  side: { type: 'text', value: (r) => r.side },
  size: { type: 'decimal', value: (r) => r.size },
  entry: { type: 'decimal', value: (r) => r.entry },
  exit: { type: 'decimal', value: (r) => r.exit },
  realised: { type: 'decimal', value: (r) => r.realised },
  'venue-fees': { type: 'decimal', value: (r) => r.venueFee },
  'builder-fees': { type: 'decimal', value: (r) => r.builderFee },
  funding: { type: 'decimal', value: (r) => r.funding },
  net: { type: 'decimal', value: (r) => r.net },
};

export function ClosedTradesTable({
  trades,
  list,
  tickOf,
  share,
}: {
  trades: readonly HistoryTrade[];
  list: string;
  tickOf: (symbol: string) => string | null;
  share?: (trade: HistoryTrade) => void;
}) {
  const { t } = historyCopy.useCopy();
  const take = takeCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const caption = futuresVenueCopy.useCopy().t('Closed positions');
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const time = useEventTime();
  const sorting = useDeskTable('closed', trades, TRADE_SORT, true);
  const steps = useRowsInSteps(sorting.rows, list);
  const pick = useRowPick(trades, tradeKey, symbolOf);
  const unit = oneUnit(trades.map((r) => r.feeAsset));
  const inUnit = (name: string) => (unit === null ? name : t('In unit', { name, unit }));
  const money = (value: string | null, asset: string | null, signed: boolean) => {
    if (value === null) return UNKNOWN;
    const text = shown(signed ? signedText(displayAmount(value)) : displayAmount(value));
    return unit !== null || asset === null ? text : `${text} ${asset}`;
  };
  const price = (r: HistoryTrade, value: string | null) => shown(fmtPrice(value, tickOf(r.symbol)));
  const sum = (key: string, name: string, read: (r: HistoryTrade) => string | null, signed = false): Column<HistoryTrade> => ({
    key,
    label: inUnit(name),
    chooserLabel: name,
    align: 'end',
    cell: (r) => money(read(r), r.feeAsset, signed),
    cellMarks: (r) => ({ 'data-cell': key, ...(signed && !hideBalances ? signOf(read(r)) : {}) }),
  });
  return (
    <>
      <Table
        caption={caption}
        dense
        scroll
        {...sorting.tableProps}
        {...pick}
        columns={sorting.columns([
          { key: 'market', label: v('Market'), cell: nameOf },
          {
            key: 'closed',
            label: t('Closed'),
            cell: (r) => (
              <Explained
                words={r.openedAt === null ? t('Opened unknown') : t('Opened', { time: time(r.openedAt) })}
                as={<time dateTime={r.closedAt} />}
              >
                {time(r.closedAt)}
              </Explained>
            ),
          },
          { key: 'side', label: v('Side'), cell: (r) => word(v, 'side', r.side), cellMarks: (r) => ({ 'data-side': r.side }) },
          {
            key: 'size',
            label: t('Size'),
            align: 'end',
            cell: (r) => shown(displayAmount(r.size)),
            cellMarks: () => ({ 'data-cell': 'size' }),
          },
          {
            key: 'entry',
            label: t('Entry'),
            align: 'end',
            cell: (r) => <Explained words={r.entry === null ? t('Opened unknown') : null}>{price(r, r.entry)}</Explained>,
            cellMarks: () => ({ 'data-cell': 'entry' }),
          },
          { key: 'exit', label: t('Exit'), align: 'end', cell: (r) => price(r, r.exit), cellMarks: () => ({ 'data-cell': 'exit' }) },
          sum('realised', v('Realised result'), (r) => r.realised, true),
          sum('venue-fees', v('Venue fee'), (r) => r.venueFee),
          sum('builder-fees', v('Our builder fee'), (r) => r.builderFee),
          sum('funding', t('Funding'), (r) => r.funding, true),
          sum('net', t('Net'), (r) => r.net, true),
          ...(share
            ? [
                {
                  key: 'keys',
                  label: '',
                  cell: (r: HistoryTrade) => (
                    <Button
                      tone="secondary"
                      size="sm"
                      aria-label={take('Share on row', { symbol: deskName(r.symbol) })}
                      onClick={() => share(r)}
                    >
                      {take('Share')}
                    </Button>
                  ),
                  cellMarks: () => ({ 'data-cell': 'keys' }),
                },
              ]
            : []),
        ])}
        rows={steps.drawn}
        rowKey={tradeKey}
        rowMarks={(r) => ({ 'data-closed': r.symbol, 'data-closed-at': r.closedAt })}
      />
      <MoreRows {...steps} />
    </>
  );
}

const FILL_SORT: DeskColumnKeys<VenueFill> = {
  time: { type: 'text', value: (f) => f.filledAt },
  market: { type: 'text', value: symbolOf },
  side: { type: 'text', value: (f) => f.side },
  price: { type: 'decimal', value: (f) => f.price },
  amount: { type: 'decimal', value: (f) => f.amount },
  'venue-fee': { type: 'decimal', value: (f) => f.venueFee },
  'builder-fee': { type: 'decimal', value: (f) => f.builderFee },
  realised: { type: 'decimal', value: (f) => f.realisedPnl },
};

export function DeskFillsTable({ fills, list }: { fills: readonly VenueFill[]; list: string }) {
  const v = venueCopy.useCopy().t;
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const time = useEventTime();
  const sorting = useDeskTable('fills', fills, FILL_SORT, true);
  const steps = useRowsInSteps(sorting.rows, list);
  const pick = useRowPick(fills, fillKey, symbolOf);
  const fee = (amount: string) => {
    const one = feeShown(amount);
    if (hideBalances) return shown(amount);
    if (one.kind === 'zero') return <span data-fee="zero">{v('Fill zero fee')}</span>;
    if (one.kind === 'rebate')
      return (
        <span data-fee="rebate" data-rebate={one.value}>
          {v('Fill venue rebate', { amount: one.value })}
        </span>
      );
    return amount;
  };
  return (
    <div data-testid="venue-fills">
      <Table
        caption={v('Trade history')}
        dense
        scroll
        {...sorting.tableProps}
        {...pick}
        columns={sorting.columns([
          { key: 'time', label: v('Time'), cell: (f) => <time dateTime={f.filledAt}>{time(f.filledAt)}</time> },
          { key: 'market', label: v('Market'), cell: nameOf },
          { key: 'side', label: v('Side'), cell: (f) => word(v, 'side', f.side), cellMarks: (f) => ({ 'data-side': f.side }) },
          {
            key: 'price',
            label: v('Price'),
            align: 'end',
            cell: (f) => shown(displayAmount(f.price)),
            cellMarks: () => ({ 'data-cell': 'price' }),
          },
          {
            key: 'amount',
            label: v('Amount'),
            align: 'end',
            cell: (f) => shown(displayAmount(f.amount)),
            cellMarks: () => ({ 'data-cell': 'amount' }),
          },
          { key: 'role', label: v('Role'), cell: (f) => word(v, 'role', f.role), cellMarks: () => ({ 'data-cell': 'role' }) },
          {
            key: 'venue-fee',
            label: v('Venue fee'),
            align: 'end',
            cell: (f) => fee(f.venueFee),
            cellMarks: () => ({ 'data-cell': 'venue-fee' }),
          },
          {
            key: 'builder-fee',
            label: v('Our builder fee'),
            align: 'end',
            cell: (f) => shown(f.builderFee),
            cellMarks: () => ({ 'data-cell': 'builder-fee' }),
          },
          { key: 'fee-asset', label: v('Fee asset'), cell: (f) => coinName(f.feeAsset), cellMarks: () => ({ 'data-cell': 'fee-asset' }) },
          {
            key: 'realised',
            label: v('Realised result'),
            align: 'end',
            cell: (f) => (f.realisedPnl === null ? UNKNOWN : shown(signedText(displayAmount(f.realisedPnl)))),
            cellMarks: (f) => ({ 'data-cell': 'realised', ...(hideBalances ? {} : signOf(f.realisedPnl)) }),
          },
        ])}
        rows={steps.drawn}
        rowKey={fillKey}
        rowMarks={(f) => ({ 'data-fill': f.fillId, 'data-client-order-id': f.venueClientOrderId ?? '' })}
      />
      <MoreRows {...steps} />
    </div>
  );
}
