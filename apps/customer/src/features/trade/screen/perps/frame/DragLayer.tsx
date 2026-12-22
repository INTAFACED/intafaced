import { dragCopy } from './drag-copy';
import { holdChip, useDeskDrag, type DragView } from './desk-drag';
import './desk-drag.css';

const SIDE_WORD = {
  left: 'Place left',
  right: 'Place right',
  above: 'Place above',
  below: 'Place below',
  swap: 'Place swap',
} as const;

function usePlaceWords(drag: DragView | null): string {
  const { t } = dragCopy.useCopy();
  if (!drag) return '';
  const { place } = drag;
  if (place === 'none') return t('Place pick');
  if (place === 'back') return t('Place back');
  if (place === 'refused') return t('Place none');
  const [name = '', ...more] = place.names;
  const where = place.whole ? t('Place whole') : more.length > 0 ? t('Place several', { name, count: more.length }) : name;
  return t(SIDE_WORD[place.side], { place: where });
}

export function DragLayer() {
  const { t } = dragCopy.useCopy();
  const { drag, ended } = useDeskDrag();
  const words = usePlaceWords(drag);
  const box = drag?.outline;
  const said = drag
    ? [t('Moving panel', { name: drag.name }), words, drag.by === 'keys' && drag.place === 'back' ? t('Keys hint') : '']
        .filter(Boolean)
        .join('. ')
    : ended
      ? t(ended.moved ? 'Dropped' : 'Cancelled', { name: ended.name })
      : '';
  return (
    <>
      {box ? (
        <div
          className="pd-drop pd-landing"
          aria-hidden="true"
          data-testid="perps-drop"
          data-back={drag.place === 'back' || undefined}
          style={{ '--pd-drop-x': box.x, '--pd-drop-y': box.y, '--pd-drop-w': box.w, '--pd-drop-h': box.h } as React.CSSProperties}
        />
      ) : null}
      {drag ? (
        <div
          className="pd-held"
          aria-hidden="true"
          data-testid="perps-held"
          data-refused={drag.place === 'refused' || undefined}
          data-by={drag.by}
          ref={drag.by === 'pointer' ? holdChip : undefined}
          style={drag.by === 'keys' && box ? { translate: `${box.x + 12}px ${box.y + 12}px` } : undefined}
        >
          <strong>{drag.name}</strong>
          <span>{words}</span>
          {drag.by === 'keys' ? <span className="pd-held-hint">{t('Keys hint')}</span> : null}
        </div>
      ) : null}
      <p className="sr-only" role="status" data-testid="perps-drag-said">
        {said}
      </p>
    </>
  );
}
