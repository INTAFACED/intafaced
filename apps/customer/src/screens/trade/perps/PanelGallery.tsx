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
  ScrollText,
  TableProperties,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import type { DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { perpsCopy } from './copy';
import { DeskIcon } from './desk-icons';
import { addRefusal, PERP_PANEL_TYPES, type PerpPanelType } from './layouts';
import { PANEL_THUMBS } from './panel-thumbs';
import { useLeaving } from './leaving';
import { usePopover } from './popover';

/** Each panel type's spoken name, its test id on the desk, and its icon in the gallery. */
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

const focusOnOpen = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

/**
 * The top bar's Add panel key and the gallery it opens: a card per panel this desk draws. A card adds its panel at once
 * and the gallery closes; one that is on the desk already, or has no room, says so and can't be pressed.
 */
export function PanelGallery({
  desk,
  open,
  setOpen,
  add,
  types = PERP_PANEL_TYPES,
  oneChart = false,
}: {
  desk: DeskWorkspaceV2;
  open: boolean;
  setOpen: (open: boolean) => void;
  add: (type: PerpPanelType) => void;
  /** The panel types this desk draws, in the gallery's order (`panelTypesOf`); the perp desk's when absent. */
  types?: readonly PerpPanelType[];
  /** The desk's one chart is bound to its market: a second chart is refused as on the desk already. */
  oneChart?: boolean;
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
          {types.filter((type) => addRefusal(desk, type, oneChart) !== 'there').map((type) => {
            const { name, icon: Icon } = PANEL_WORDS[type];
            const refusal = addRefusal(desk, type, oneChart);
            return (
              <Button
                key={type}
                tone="bare"
                className="lo-widget-card"
                disabled={refusal !== null}
                onClick={() => {
                  setOpen(false);
                  add(type);
                }}
                data-testid={`perps-gallery-${type}`}
              >
                <span className="lo-widget-title">{t(name)}</span>
                {refusal ? <span className="lo-menu-sub">{t(refusal === 'there' ? 'On the desk' : 'No room')}</span> : null}
                <span className="lo-thumb" aria-hidden="true">
                  {PANEL_THUMBS[type] ?? <Icon />}
                </span>
              </Button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
