import type { DeskPanel } from '@intafaced/contracts/desk-layouts-preferences';
import { Button, Segmented } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import type { VenueMarket } from '../../venue-api';
import { linkCopy } from './link-copy';
import { usePanelRows, useRowsMarket } from './panel-market';
import './link-rows.css';

export type RowScope = 'all' | 'market';
export type RowScopeHead = { value: RowScope; set: (next: RowScope) => void };

export const ROW_SCOPED: readonly string[] = ['positions', 'orders'];

export const rowScopeOf = (settings: DeskPanel['settings']): RowScope => (settings.rows === 'market' ? 'market' : 'all');

export function RowScopeSwitch({
  head,
  market,
  narrowed,
  onPick,
}: {
  head: RowScopeHead;
  market: VenueMarket;
  narrowed: boolean;
  onPick: () => void;
}) {
  const { t } = linkCopy.useCopy();
  return (
    <span className="pd-head-cell pd-head-rows" data-lit-segmented="ranges">
      <Segmented<RowScope | 'typed'>
        label={t('Rows shown')}
        value={narrowed ? 'typed' : head.value}
        onChange={(next) => {
          onPick();
          if (next !== 'typed') head.set(next);
        }}
        options={[
          { value: 'all', label: t('All short'), name: t('All markets') },
          { value: 'market', label: market.baseAsset, name: t('This market', { symbol: market.symbol }) },
        ]}
      />
    </span>
  );
}

export function RowsNote({ total, shown, alone = false }: { total: number | undefined; shown: number | undefined; alone?: boolean }) {
  const { t } = linkCopy.useCopy();
  const market = useRowsMarket();
  const panel = usePanelRows();
  const desktop = useAppProduct() === 'desktop';
  if (!market || !panel || total === undefined || shown === undefined) return null;
  const hidden = total - shown;
  if (desktop && (hidden <= 0 || (shown === 0 && !alone))) return null;
  return (
    <p className={desktop ? 'pd-rows-note' : 'lt-note pd-rows-note'} role="status" data-testid="panel-rows-note" data-hidden={hidden}>
      <span>{t(desktop ? 'Rows hidden' : 'Rows filtered', { asset: market.asset, count: hidden })}</span>
      <Button tone={desktop ? 'bare' : 'quiet'} size="sm" onClick={panel.showAll}>
        {t(desktop ? 'Show all' : 'Show every market')}
      </Button>
    </p>
  );
}
