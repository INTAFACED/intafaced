import { Suspense } from 'react';
import { PieChart, ShieldAlert, type LucideIcon } from 'lucide-react';
import { useAppProduct } from '@intafaced/ui/product';
import { Button } from '@intafaced/ui/lit';
import { lazyPart, STAY_ON_PAGE } from '../../../../shared/lazy-room';
import type { Widget, WidgetView } from '../summit/desk-plan';
import { perpsCopy } from './copy';
import { DeskIcon } from './desk-icons';
import { dragCopy } from './frame/drag-copy';
import type { WidgetAdder } from './frame/widget-adder';
import { PERP_PANEL_TYPES, type PerpPanelType } from './layouts';
import { useLeaving } from './leaving';
import { PANEL_WORDS } from './panel-words';
import { usePopover } from './popover';

export { PANEL_WORDS } from './panel-words';

const PanelThumb = lazyPart(() => import('./PanelGalleryMenu').then((m) => ({ default: m.PanelThumb })), STAY_ON_PAGE);

const VIEW_WORDS = {
  exposure: { name: 'Portfolio exposure', icon: PieChart },
  protection: { name: 'Waiting exits', icon: ShieldAlert },
} as const satisfies Record<WidgetView, { name: string; icon: LucideIcon }>;
const VIEWS = ['exposure', 'protection'] as const satisfies readonly WidgetView[];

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
  const { t: d } = dragCopy.useCopy();
  const wide = useAppProduct() === 'desktop';
  const { id, key } = usePopover(open, () => setOpen(false));
  const leave = useLeaving(open || null, focusOnOpen);
  const widgets: Widget[] = [...types.map((type) => ({ type })), ...(views ? VIEWS.map((view) => ({ type: 'asset' as const, view })) : [])];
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
        <div
          id={id}
          className="lo-panel lo-menu lo-widgets"
          role="dialog"
          aria-label={t('Add panel')}
          tabIndex={-1}
          ref={leave.ref}
          {...leave.marks}
          data-testid="perps-gallery"
        >
          {widgets.map((widget) => {
            const { type, view } = widget;
            const { name, icon: Icon } = view ? VIEW_WORDS[view] : PANEL_WORDS[type];
            const refusal = open ? adder.refusal(widget) : null;
            return (
              <Button
                key={view ?? type}
                tone="bare"
                className="lo-widget-card"
                disabled={refusal !== null}
                title={wide && !refusal ? d('Drag card') : undefined}
                onPointerDown={(e) => adder.drag(e, widget, t(name), () => setOpen(false))}
                onClick={() => {
                  setOpen(false);
                  const panelId = adder.add(widget);
                  if (panelId !== null) added?.(panelId);
                }}
                data-testid={`perps-gallery-${view ?? type}`}
              >
                <span className="lo-widget-title">{t(name)}</span>
                {refusal ? <span className="lo-menu-sub">{t(refusal === 'there' ? 'On the desk' : 'No room')}</span> : null}
                <span className="lo-thumb" aria-hidden="true">
                  <Suspense fallback={<Icon />}>
                    <PanelThumb kind={view ?? type} wide={wide} fallback={<Icon />} />
                  </Suspense>
                </span>
              </Button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
