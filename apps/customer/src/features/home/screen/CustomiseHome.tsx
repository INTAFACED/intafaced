import { useState } from 'react';
import { ArrowDown, ArrowUp, SlidersHorizontal } from 'lucide-react';
import { Button, Checkbox } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { homeCopy } from './copy';
import type { HomeLayout, SaveOutcome } from './tiles-data';
import { canMove, isHidden, moved, orderedTiles, withHidden, type HomeTileId } from './tiles';

const TILE_NAME = {
  started: 'Tile started',
  work: 'Tile work',
  activity: 'Tile activity',
  markets: 'Tile markets',
} as const satisfies Record<HomeTileId, string>;

const OUTCOME = {
  saved: 'Layout saved',
  conflict: 'Layout conflict',
  refused: 'Layout refused',
  'not-saved': 'Layout not saved',
} as const satisfies Record<SaveOutcome, string>;

export function CustomiseHome({ home }: { home: HomeLayout }) {
  const { t } = homeCopy.useCopy();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<SaveOutcome | null>(null);
  const order = orderedTiles(home.layout);
  const disabled = busy || home.loading;

  const store = async (next: Parameters<HomeLayout['save']>[0]) => {
    setBusy(true);
    setOutcome(null);
    setOutcome(await home.save(next));
    setBusy(false);
  };

  const close = () => {
    setOpen(false);
    setOutcome(null);
  };

  return (
    <>
      <Button tone="quiet" onClick={() => setOpen(true)}>
        <SlidersHorizontal size={14} aria-hidden="true" />
        {t('Customise Home')}
      </Button>
      {open ? (
        <Sheet open title={t('Customise Home')} onClose={close}>
          <p className="lt-hint">{t('Customise hint')}</p>
          <ul className="lt-rows" aria-busy={disabled || undefined}>
            {order.map((id) => {
              const name = t(TILE_NAME[id]);
              const hidden = isHidden(home.layout, id);
              return (
                <li key={id} data-tile={id} data-hidden={hidden}>
                  <Checkbox
                    checked={!hidden}
                    disabled={disabled}
                    aria-label={t('Show tile', { tile: name })}
                    onCheckedChange={(checked) => void store(withHidden(home.layout, id, !checked))}
                  >
                    {name}
                    {hidden ? <small>{t('Tile hidden')}</small> : null}
                  </Checkbox>
                  {id === 'started' ? null : (
                    <span className="lt-actions">
                      <Button
                        tone="quiet"
                        disabled={disabled || !canMove(home.layout, id, -1)}
                        aria-label={t('Move up', { tile: name })}
                        onClick={() => void store(moved(home.layout, id, -1))}
                      >
                        <ArrowUp size={14} aria-hidden="true" />
                      </Button>
                      <Button
                        tone="quiet"
                        disabled={disabled || !canMove(home.layout, id, 1)}
                        aria-label={t('Move down', { tile: name })}
                        onClick={() => void store(moved(home.layout, id, 1))}
                      >
                        <ArrowDown size={14} aria-hidden="true" />
                      </Button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="lt-hint">{t('Customise default unset')}</p>
          {outcome ? (
            <p className="lt-hint" role="status" data-outcome={outcome}>
              {t(OUTCOME[outcome])}
            </p>
          ) : null}
          <div className="lt-actions">
            <Button tone="secondary" disabled={disabled} onClick={() => void store({ order: home.layout?.order ?? [], hidden: [] })}>
              {t('Reset')}
            </Button>
            <Button tone="primary" onClick={close}>
              {t('Done')}
            </Button>
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
