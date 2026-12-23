import { Suspense } from 'react';
import { Button } from '@intafaced/ui/lit';
import { lazyPart, STAY_ON_PAGE } from '../../../../shared/lazy-room';
import { perpsCopy } from './copy';
import { DeskIcon } from './desk-icons';
import type { WidgetAdder } from './frame/widget-adder';
import { PERP_PANEL_TYPES, type PerpPanelType } from './layouts';
import { useLeaving } from './leaving';
import { usePopover } from './popover';

export { PANEL_WORDS } from './panel-words';

const PanelGalleryMenu = lazyPart(() => import('./PanelGalleryMenu').then((m) => ({ default: m.PanelGalleryMenu })), STAY_ON_PAGE);

const focusOnOpen = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

export function PanelGallery({
  open,
  setOpen,
  adder,
  added,
  views = false,
  types = PERP_PANEL_TYPES,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  adder: WidgetAdder;
  added?: (panelId: string) => void;
  views?: boolean;
  types?: readonly PerpPanelType[];
}) {
  const { t } = perpsCopy.useCopy();
  const { id, key } = usePopover(open, () => setOpen(false));
  const leave = useLeaving(open || null, focusOnOpen);
  return (
    <div className="pd-add">
      <Button
        ref={key}
        tone="bare"
        className="add-widget"
        aria-label={t('Add panel')}
        title={t('Add panel')}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        data-testid="perps-panel-add"
      >
        <span className="add-widget-icon">
          <DeskIcon name="plus" />
        </span>
        <span className="add-widget-words">{t('Add panel')}</span>
      </Button>
      {leave.shown ? (
        <Suspense fallback={null}>
          <PanelGalleryMenu id={id} open={open} setOpen={setOpen} adder={adder} added={added} views={views} types={types} leave={leave} />
        </Suspense>
      ) : null}
    </div>
  );
}
