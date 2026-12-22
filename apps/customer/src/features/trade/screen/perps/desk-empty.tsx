import { ClipboardList, History, ListOrdered } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { perpsCopy } from './copy';
import { linkCopy } from './link-copy';

export type DeskEmptyKind = 'positions' | 'orders' | 'history' | 'recent';

const ICON = { positions: ClipboardList, orders: ListOrdered, history: History, recent: ListOrdered } as const;

export function useNoneWords() {
  const { t } = perpsCopy.useCopy();
  return (kind: DeskEmptyKind | 'past' | 'side', asset: string | undefined): string =>
    asset === undefined || kind === 'side' ? t(`None ${kind}`) : t(`None ${kind} on`, { asset });
}

export function DeskEmpty({
  kind,
  text,
  asset,
  onTrade,
  showAll,
}: {
  kind: DeskEmptyKind;
  text: string;
  asset: string;
  onTrade: () => void;
  showAll?: () => void;
}) {
  const { t } = perpsCopy.useCopy();
  const link = linkCopy.useCopy().t;
  const trade = (
    <Button tone="secondary" size="sm" onClick={onTrade} data-testid={`perps-empty-trade-${kind}`}>
      {t('Trade asset', { asset })}
    </Button>
  );
  if (useAppProduct() === 'desktop')
    return (
      <div className="pd-none" data-testid={`perps-empty-${kind}`}>
        <p>{text}</p>
        {showAll ? (
          <Button tone="secondary" size="sm" onClick={showAll}>
            {link('Show all')}
          </Button>
        ) : (
          trade
        )}
      </div>
    );
  const Icon = ICON[kind];
  return (
    <div className="pd-empty" data-lit-keys="small" data-testid={`perps-empty-${kind}`}>
      <Icon className="pd-empty-icon" aria-hidden="true" />
      <p className="pd-empty-text">{text}</p>
      {trade}
    </div>
  );
}
