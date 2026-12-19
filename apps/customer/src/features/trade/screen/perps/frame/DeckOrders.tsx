import { useState } from 'react';
import { Segmented } from '@intafaced/ui/lit';
import { perpsCopy } from '../copy';

type Shown = 'open' | 'history';

export function DeckOrders({ open, history }: { open: React.ReactNode; history: React.ReactNode }) {
  const { t } = perpsCopy.useCopy();
  const [shown, setShown] = useState<Shown>('open');
  return (
    <div className="pd-deck-orders" data-lit-segmented="tabs-line" data-testid="perps-deck-orders">
      <Segmented<Shown>
        label={t('Orders')}
        value={shown}
        onChange={setShown}
        options={[
          { value: 'open', label: t('Orders') },
          { value: 'history', label: t('Recent orders') },
        ]}
      />
      {shown === 'open' ? open : history}
    </div>
  );
}
