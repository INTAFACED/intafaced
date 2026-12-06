import { Tag } from '@intafaced/ui/lit';
import { Table, type Column } from '@intafaced/ui/lit/templates';
import { usePaperOptionPositions } from '../options/data';
import { useFigure } from '../options/shared';
import type { PaperOptionPosition } from '../rooms/api';
import { Refusal } from '../rooms/RoomNotices';
import { fmtAmount } from '../rooms/ui';
import { isHeldPaperPosition, usePaperPositionName } from './option-lines';
import { deskOptionsCopy } from './options-copy';

/**
 * The paper option positions held, under the desk's own positions: each contract, marked Paper, with its size, average
 * price, cost, its mark at the contract's bid and the P&L from that mark (svc-trade `options.paperPositions`). Nothing
 * shows until one is held; a read that fails says so. Paper figures say TEST and never touch a real balance.
 */
export function PaperOptionPositions() {
  const { t } = deskOptionsCopy.useCopy();
  const figure = useFigure();
  const name = usePaperPositionName();
  const read = usePaperOptionPositions();
  if (read.status === 'error')
    return (
      <Refusal words={{ title: t('Paper positions unread'), body: t('Paper positions unread body') }} onRetry={read.retry} size="inline" />
    );
  if (read.status !== 'ready') return null;
  const held = read.data.filter(isHeldPaperPosition);
  if (held.length === 0) return null;
  const money = (value: string | null) => figure(fmtAmount(value), true);
  const columns: Column<PaperOptionPosition>[] = [
    {
      key: 'contract',
      label: t('Paper contract'),
      cell: (p) => (
        <span className="pdo-paper-contract">
          <span title={p.symbol}>{name(p)}</span> <Tag tone="neutral">{t('Paper')}</Tag>
        </span>
      ),
    },
    { key: 'qty', label: t('Paper size'), align: 'end', cell: (p) => figure(fmtAmount(p.qty), true) },
    { key: 'avg', label: t('Paper average'), align: 'end', cell: (p) => money(p.avgPrice) },
    { key: 'mark', label: t('Paper mark'), align: 'end', cell: (p) => money(p.mark) },
    { key: 'cost', label: t('Paper cost'), align: 'end', cell: (p) => money(p.cost) },
    {
      key: 'pnl',
      label: t('Paper P&L'),
      align: 'end',
      cell: (p) => money(p.unrealized),
      cellMarks: () => ({ 'data-testid': 'perps-paper-option-pnl' }),
    },
  ];
  return (
    <section className="pdo-paper-positions" data-testid="perps-paper-option-positions" aria-label={t('Paper positions')}>
      <Table caption={t('Paper positions')} dense scroll columns={columns} rows={held} rowKey={(p) => p.marketId} />
      <p className="pds-note">{t('Paper positions note')}</p>
    </section>
  );
}
