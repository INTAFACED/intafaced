import { PieChart, ShieldAlert, type LucideIcon } from 'lucide-react';
import { useAppProduct } from '@intafaced/ui/product';
import { Button } from '@intafaced/ui/lit';
import type { Widget, WidgetView } from '../summit/desk-plan';
import { perpsCopy } from './copy';
import { dragCopy } from './frame/drag-copy';
import type { WidgetAdder } from './frame/widget-adder';
import type { PerpPanelType } from './layouts';
import { PANEL_WORDS } from './panel-words';
import { DESKTOP_THUMBS, PANEL_THUMBS } from './panel-thumbs';
import type { Leaving } from './leaving';

const VIEW_WORDS = {
  exposure: { name: 'Portfolio exposure', icon: PieChart },
  protection: { name: 'Waiting exits', icon: ShieldAlert },
} as const satisfies Record<WidgetView, { name: string; icon: LucideIcon }>;
const VIEWS = ['exposure', 'protection'] as const satisfies readonly WidgetView[];

export function PanelGalleryMenu({
  id,
  open,
  setOpen,
  adder,
  added,
  views,
  types,
  leave,
}: {
  id: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  adder: WidgetAdder;
  added?: (panelId: string) => void;
  views: boolean;
  types: readonly PerpPanelType[];
  leave: Leaving;
}) {
  const { t } = perpsCopy.useCopy();
  const { t: d } = dragCopy.useCopy();
  const wide = useAppProduct() === 'desktop';
  const thumbs = wide ? DESKTOP_THUMBS : PANEL_THUMBS;
  const widgets: Widget[] = [...types.map((type) => ({ type })), ...(views ? VIEWS.map((view) => ({ type: 'asset' as const, view })) : [])];
  return (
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
              {thumbs[view ?? type] ?? <Icon />}
            </span>
          </Button>
        );
      })}
    </div>
  );
}
