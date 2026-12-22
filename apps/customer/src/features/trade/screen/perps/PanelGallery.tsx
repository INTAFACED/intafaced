import {
  ArrowLeftRight,
  ChartCandlestick,
  ChartLine,
  ChartSpline,
  CircleDollarSign,
  ClipboardList,
  History,
  LayoutList,
  MessagesSquare,
  ListOrdered,
  Rows3,
  ScanSearch,
  PieChart,
  ScrollText,
  ShieldAlert,
  TableProperties,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { useAppProduct } from '@intafaced/ui/product';
import { Button } from '@intafaced/ui/lit';
import type { Widget, WidgetView } from '../summit/desk-plan';
import { perpsCopy } from './copy';
import { DeskIcon } from './desk-icons';
import { dragCopy } from './frame/drag-copy';
import type { WidgetAdder } from './frame/widget-adder';
import { PERP_PANEL_TYPES, type PerpPanelType } from './layouts';
import { GALLERY_ART } from './gallery-art';
import { PANEL_THUMBS } from './panel-thumbs';
import { useLeaving } from './leaving';
import { usePopover } from './popover';
import './gallery.css';

export const PANEL_WORDS = {
  watchlist: { name: 'Markets', testId: 'perps-markets', icon: LayoutList },
  scanner: { name: 'Scanner', testId: 'perps-scanner', icon: ScanSearch },
  asset: { name: 'Asset', testId: 'perps-asset', icon: CircleDollarSign },
  chart: { name: 'Chart', testId: 'perps-chart', icon: ChartCandlestick },
  positions: { name: 'Positions and orders', testId: 'perps-blotter', icon: ClipboardList },
  orders: { name: 'Orders', testId: 'perps-orders', icon: ListOrdered },
  'order-entry': { name: 'Order', testId: 'perps-ticket', icon: ArrowLeftRight },
  depth: { name: 'Ladder', testId: 'perps-depth', icon: Rows3 },
  tape: { name: 'Trades', testId: 'perps-tape', icon: ScrollText },
  account: { name: 'Account', testId: 'perps-account', icon: UserRound },
  pnl: { name: 'Account pnl', testId: 'perps-pnl', icon: ChartLine },
  'closed-trades': { name: 'Closed trades', testId: 'perps-closed-trades', icon: History },
  'option-chain': { name: 'Options chain', testId: 'perps-option-chain', icon: TableProperties },
  'option-payoff': { name: 'Payoff', testId: 'perps-option-payoff', icon: ChartSpline },
  social: { name: 'Social', testId: 'social-widget', icon: MessagesSquare },
} as const satisfies Record<PerpPanelType, { name: string; testId: string; icon: LucideIcon }>;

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
  const thumbs: typeof GALLERY_ART = wide ? GALLERY_ART : PANEL_THUMBS;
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
                disabled={!wide && refusal !== null}
                aria-disabled={(wide && refusal !== null) || undefined}
                title={wide && !refusal ? d('Drag card') : undefined}
                onPointerDown={(e) => (refusal ? undefined : adder.drag(e, widget, t(name), () => setOpen(false)))}
                onClick={() => {
                  if (refusal) return;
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
      ) : null}
    </div>
  );
}
