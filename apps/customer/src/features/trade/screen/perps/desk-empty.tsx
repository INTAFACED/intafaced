import { ClipboardList, History, ListOrdered } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { perpsCopy } from './copy';

export type DeskEmptyKind = 'positions' | 'orders' | 'history' | 'recent';

const ICON = { positions: ClipboardList, orders: ListOrdered, history: History, recent: ListOrdered } as const;

export function DeskEmpty({ kind, text, asset, onTrade }: { kind: DeskEmptyKind; text: string; asset: string; onTrade: () => void }) {
  const { t } = perpsCopy.useCopy();
  const Icon = ICON[kind];
  return (
    <div className="pd-empty" data-lit-keys="small" data-testid={`perps-empty-${kind}`}>
      <Icon className="pd-empty-icon" aria-hidden="true" />
      <p className="pd-empty-text">{text}</p>
      <Button tone="secondary" size="sm" onClick={onTrade} data-testid={`perps-empty-trade-${kind}`}>
        {t('Trade asset', { asset })}
      </Button>
    </div>
  );
}
