import { createContext, useContext } from 'react';
import type { DeskPanel } from '@intafaced/contracts/desk-layouts-preferences';
import { Button, Segmented } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../venue-api';
import { linkCopy } from './link-copy';
import { usePanelMarket } from './panel-market';

export type RowScope = 'all' | 'market';
export type RowScopeHead = { value: RowScope; set: (next: RowScope) => void };

export const ROW_SCOPED: readonly string[] = ['positions', 'orders'];

export const rowScopeOf = (settings: DeskPanel['settings']): RowScope => (settings.rows === 'market' ? 'market' : 'all');

type PanelRows = { choose: ((symbol: string) => void) | null; showAll: () => void };

const PanelRowsContext = createContext<PanelRows | null>(null);
const NotedContext = createContext(false);

export const PanelRowsProvider = PanelRowsContext.Provider;

export const usePanelRows = () => useContext(PanelRowsContext);

export function shownOn<T>(rows: readonly T[], symbolOf: (row: T) => string, symbol: string | undefined): { rows: T[]; hidden: number } {
  if (!symbol) return { rows: [...rows], hidden: 0 };
  const kept = rows.filter((row) => symbolOf(row) === symbol);
  return { rows: kept, hidden: rows.length - kept.length };
}

export function RowScopeSwitch({ head, market, onPick }: { head: RowScopeHead; market: VenueMarket; onPick: () => void }) {
  const { t } = linkCopy.useCopy();
  return (
    <span className="pd-head-cell pd-head-rows" data-lit-segmented="ranges">
      <Segmented<RowScope>
        label={t('Rows shown')}
        value={head.value}
        onChange={(next) => {
          onPick();
          head.set(next);
        }}
        options={[
          { value: 'all', label: t('All short'), name: t('All markets') },
          { value: 'market', label: market.baseAsset, name: t('This market', { symbol: market.symbol }) },
        ]}
      />
    </span>
  );
}

export function RowsNoted({ hidden, children }: { hidden: number; children: React.ReactNode }) {
  return (
    <>
      <RowsNote hidden={hidden} />
      <NotedContext.Provider value>{children}</NotedContext.Provider>
    </>
  );
}

export function RowsNote({ hidden }: { hidden: number }) {
  const { t } = linkCopy.useCopy();
  const market = usePanelMarket();
  const rows = usePanelRows();
  const noted = useContext(NotedContext);
  if (!market || noted) return null;
  return (
    <p className="lt-note pd-rows-note" role="status" data-testid="panel-rows-note" data-hidden={hidden}>
      <span>{t('Rows filtered', { asset: market.asset, count: hidden })}</span>
      {rows ? (
        <Button tone="quiet" size="sm" onClick={rows.showAll}>
          {t('Show every market')}
        </Button>
      ) : null}
    </p>
  );
}
