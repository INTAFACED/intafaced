import {
  ArrowLeftRight,
  ChartCandlestick,
  ChartLine,
  ChartSpline,
  CircleDollarSign,
  ClipboardList,
  History,
  LayoutGridPlus,
  LayoutList,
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
import { useEventListener } from '../../../shared/outside';
import { perpsCopy } from './copy';
import { addRefusal, PERP_PANEL_TYPES, type PerpPanelType } from './layouts';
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
} as const satisfies Record<PerpPanelType, { name: string; testId: string; icon: LucideIcon }>;

const focusOnOpen = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

/**
 * The top bar's Add panel key and the gallery it opens: a card per panel this desk draws. A card adds its panel at once
 * and the gallery stays open for the next; one that is on the desk already, or has no room, says so and can't be pressed.
 */
export function PanelGallery({
  desk,
  open,
  setOpen,
  add,
}: {
  desk: DeskWorkspaceV2;
  open: boolean;
  setOpen: (open: boolean) => void;
  add: (type: PerpPanelType) => void;
}) {
  const { t } = perpsCopy.useCopy();
  const { id, key } = usePopover(open, () => setOpen(false));
  useEventListener<PointerEvent>(typeof document === 'undefined' || !open ? null : document, 'pointerdown', (e) => {
    const box = document.getElementById(id);
    const path = e.composedPath();
    if (!(box && path.includes(box)) && !(key.current && path.includes(key.current))) setOpen(false);
  });
  return (
    <div className="pd-add">
      <Button
        ref={key}
        tone="secondary"
        size="sm"
        aria-label={t('Add panel')}
        title={t('Add panel')}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        data-lit-part="icon"
        data-testid="perps-panel-add"
      >
        <LayoutGridPlus className="pd-panel-add-icon" aria-hidden="true" />
        <span className="pd-panel-add-label">{t('Add panel')}</span>
      </Button>
      {open ? (
        <div
          id={id}
          className="pd-presets pd-gallery"
          role="dialog"
          aria-label={t('Add panel')}
          tabIndex={-1}
          ref={focusOnOpen}
          data-testid="perps-gallery"
        >
          {PERP_PANEL_TYPES.map((type) => {
            const { name, icon: Icon } = PANEL_WORDS[type];
            const refusal = addRefusal(desk, type);
            return (
              <Button
                key={type}
                tone="quiet"
                className="pd-preset"
                disabled={refusal !== null}
                onClick={() => add(type)}
                data-testid={`perps-gallery-${type}`}
              >
                <span className="pd-preset-title">{t(name)}</span>
                {refusal ? (
                  <span className="pd-gallery-note">{t(refusal === 'there' ? 'On the desk' : 'No room')}</span>
                ) : (
                  <Icon className="pd-gallery-icon" aria-hidden="true" />
                )}
              </Button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
