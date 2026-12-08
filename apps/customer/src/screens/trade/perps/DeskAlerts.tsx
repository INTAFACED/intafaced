import { Suspense, useRef } from 'react';
import { Button, ButtonLink, PortalContainer } from '@intafaced/ui/lit';
import { lazyPart } from '../../../shared/lazy-room';
import { useSession } from '../../../features/session/session';
import type { VenueMarket } from '../../../features/trade/venue-api';
import type { PriceAlert } from '../../notifications/notify-api';
import { deskAlertsCopy } from './alerts-copy';
// The market search's stylesheet enters the desk's cascade here, ahead of the overlays', as it did when this file drew the
// search itself (DeskAlertsHub.tsx does now).
import './markets.css';
import { OverlayIcon } from './overlay-parts';
import { useLeaving, type Leaving } from './leaving';
import { usePopover } from './popover';
import './alerts.css';

/** The signed-in panel and the alert dialog load the first time either opens: the desk opens without them. */
const SignedIn = lazyPart(() => import('./DeskAlertsHub'));

/** Loads them ahead of a press (a test that opens them as a browser does once they arrived). */
export const preloadAlertsPanel = () => SignedIn.preload();

/**
 * What the alert dialog is doing: adding an alert (on the market of the chart that opened it, else the desk's, unless the
 * person names another) or editing one.
 */
export type AlertDialogState = { mode: 'create'; symbol?: string; price?: string } | { mode: 'edit'; alert: PriceAlert };

/**
 * The perp desk's alerts: the panel the top bar's bell opens (the alerts that fired, the person's open ones, their empty state and Add alert)
 * and the alert dialog beside it (market, trigger, target price, Cancel and Save), which the chart's alert key opens too.
 * Both are drawn inside the desk, so they keep its palette; every call goes through `notify-api.ts`. An alert made here
 * names the venue's market by its symbol.
 */
export function DeskAlerts({
  market,
  perps,
  listing,
  venue,
  panel,
  closePanel,
  dialog,
  setDialog,
  bell,
}: {
  market: VenueMarket;
  /** The venue's listed perps, so an alert named on another of them shows that market's mark and tick. */
  perps: readonly VenueMarket[];
  /** Every market the venue lists, spot included: the alert's market is chosen from these, with the desk's market search. */
  listing: readonly VenueMarket[];
  /** The venue's name, as the market search says it. */
  venue: string;
  panel: boolean;
  closePanel: () => void;
  dialog: AlertDialogState | null;
  setDialog: (next: AlertDialogState | null) => void;
  /** The top bar's key the panel hangs from. */
  bell?: React.RefObject<HTMLButtonElement | null>;
}) {
  const { api, userId } = useSession();
  const hub = useRef<HTMLElement | null>(null);
  const closeDialog = () => {
    setDialog(null);
    hub.current?.focus({ preventScroll: true });
  };
  const { id, key } = usePopover(panel || dialog !== null, dialog ? closeDialog : closePanel, '[data-testid="perps-alerts-bell"]');
  const leave = useLeaving(panel || null);
  const layer = useRef<HTMLDivElement | null>(null);
  if (!leave.shown && !dialog) return null;
  return (
    <div
      id={id}
      className="pda"
      data-testid="perps-alerts-layer"
      ref={(el) => {
        layer.current = el;
        key.current = bell?.current ?? null;
        hangFrom(el, key.current);
      }}
    >
      {userId ? (
        <PortalContainer container={layer}>
          <Suspense fallback={null}>
            <SignedIn
              api={api}
              userId={userId}
              market={market}
              perps={perps}
              listing={listing}
              venue={venue}
              panel={leave.shown !== null}
              leave={leave}
              dialog={dialog}
              setDialog={setDialog}
              closeDialog={closeDialog}
              hub={hub}
            />
          </Suspense>
        </PortalContainer>
      ) : (
        <SignedOut leave={leave} />
      )}
    </div>
  );
}

function SignedOut({ leave }: { leave: Leaving }) {
  const { t } = deskAlertsCopy.useCopy();
  const here = typeof location === 'undefined' ? '/trade/perps' : location.pathname + location.search;
  return (
    <section
      className="lo-panel lo-menu lo-alerts"
      role="dialog"
      aria-label={t('Alerts')}
      data-testid="perps-alerts"
      ref={leave.leaving ? leave.ref : focusOnOpen}
      {...leave.marks}
      tabIndex={-1}
    >
      <HubHead />
      <div className="lo-alerts-empty">
        <OverlayIcon name="bell" className="lo-alert-bell" />
        <p>{t('Signed out')}</p>
        <ButtonLink size="sm" href={`/login?redirect=${encodeURIComponent(here)}`}>
          {t('Sign in')}
        </ButtonLink>
      </div>
    </section>
  );
}

/** The panel's heading: its title, and Add new where the person may add an alert. */
export function HubHead({ add }: { add?: () => void }) {
  const { t } = deskAlertsCopy.useCopy();
  return (
    <header className="lo-alerts-head">
      <h2 className="lo-alerts-title">{t('Alerts')}</h2>
      {add ? (
        <Button tone="bare" className="lo-alerts-new" onClick={add} data-testid="perps-alerts-new">
          <OverlayIcon name="plus" className="lo-plus-tiny" />
          {t('Add new')}
        </Button>
      ) : null}
    </header>
  );
}

/** A panel takes the focus as it opens, so the keyboard is in it and Escape closes it. */
export function focusOnOpen(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}

/** The panel hangs from its key: its end edge just past the key's, wherever the bar puts it. */
function hangFrom(layer: HTMLElement | null, key: HTMLElement | null) {
  const room = layer?.offsetParent?.getBoundingClientRect();
  const at = key?.getBoundingClientRect();
  if (!layer || !room || !at) return;
  const end = getComputedStyle(layer).direction === 'rtl' ? at.left - room.left : room.right - at.right;
  layer.style.setProperty('--pda-end', `${Math.max(8, end - 4)}px`);
  layer.style.setProperty('--pda-top', `${at.bottom - room.top + 6}px`);
}
