import { Suspense, useRef } from 'react';
import { flushSync } from 'react-dom';
import { Button, ButtonLink, PortalContainer } from '@intafaced/ui/lit';
import { lazyPart } from '../../../../shared/lazy-room';
import { useAppProduct } from '@intafaced/ui/product';
import { useSession } from '../../../session';
import type { VenueMarket } from '../../venue-api';
import { useAlertFormAsked, type AlertDialogState, type AlertNear } from './alerts-open';
import { deskAlertsCopy } from './alerts-copy';
import './markets.css';
import { OverlayIcon } from './overlay-parts';
import { useLeaving, type Leaving } from './leaving';
import { usePopover } from './popover';
import './alerts.css';

const SignedIn = lazyPart(() => import('./DeskAlertsHub'));

export const preloadAlertsPanel = () => SignedIn.preload();

export type { AlertDialogState };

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
  perps: readonly VenueMarket[];
  listing: readonly VenueMarket[];
  venue: string;
  panel: boolean;
  closePanel: () => void;
  dialog: AlertDialogState | null;
  setDialog: (next: AlertDialogState | null) => void;
  bell?: React.RefObject<HTMLButtonElement | null>;
}) {
  const { api, userId } = useSession();
  const hub = useRef<HTMLElement | null>(null);
  const closeDialog = () => {
    flushSync(() => setDialog(null));
    hub.current?.focus({ preventScroll: true });
  };
  const { id, key } = usePopover(panel || dialog !== null, dialog ? closeDialog : closePanel, '[data-testid="perps-alerts-bell"]');
  useAlertFormAsked(setDialog);
  const leave = useLeaving(panel || null);
  const layer = useRef<HTMLDivElement | null>(null);
  const desktop = useAppProduct() === 'desktop';
  if (!leave.shown && !dialog) return null;
  const near = desktop && !leave.shown ? dialog?.near : undefined;
  return (
    <div
      id={id}
      className="pda"
      data-testid="perps-alerts-layer"
      ref={(el) => {
        layer.current = el;
        key.current = bell?.current ?? null;
        if (!near || !standBeside(el, near)) hangFrom(el, key.current);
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

export function HubHead({ add, on }: { add?: () => void; on?: number }) {
  const { t } = deskAlertsCopy.useCopy();
  return (
    <header className="lo-alerts-head">
      <span className="pda-head">
        <h2 className="lo-alerts-title">{t('Alerts')}</h2>
        {on ? (
          <span className="pda-on" data-testid="perps-alerts-on">
            {t('On now', { count: on })}
          </span>
        ) : null}
      </span>
      {add ? (
        <Button tone="bare" className="lo-alerts-new" onClick={add} data-testid="perps-alerts-new">
          <OverlayIcon name="plus" className="lo-plus-tiny" />
          {t('Add new')}
        </Button>
      ) : null}
    </header>
  );
}

export function focusOnOpen(el: HTMLElement | null) {
  el?.focus({ preventScroll: true });
}

const FORM_PX = 400;
const CLEAR_PX = 8;

function standBeside(layer: HTMLElement | null, near: AlertNear): boolean {
  const room = layer?.offsetParent?.getBoundingClientRect();
  if (!layer || !room || getComputedStyle(layer).direction === 'rtl') return false;
  const furthest = room.width - FORM_PX - CLEAR_PX;
  const end = near.under
    ? room.right - near.right
    : near.left - room.left >= FORM_PX + 2 * CLEAR_PX
      ? room.right - near.left + CLEAR_PX
      : room.right - near.right - CLEAR_PX - FORM_PX;
  const drop = near.under ? near.bottom - 4 : (near.top + near.bottom) / 2 - FORM_PX / 2;
  layer.dataset.near = '';
  layer.style.setProperty('--pda-end', `${Math.min(furthest, Math.max(CLEAR_PX, end))}px`);
  layer.style.setProperty('--pda-near', `${Math.max(0, drop - room.top)}px`);
  return true;
}

function hangFrom(layer: HTMLElement | null, key: HTMLElement | null) {
  const room = layer?.offsetParent?.getBoundingClientRect();
  const from = key?.getClientRects().length ? key : layer?.closest('.pd-room')?.querySelector('.pd-head');
  const at = from?.getBoundingClientRect();
  if (!layer || !room || !at) return;
  delete layer.dataset.near;
  const end = getComputedStyle(layer).direction === 'rtl' ? at.left - room.left : room.right - at.right;
  layer.style.setProperty('--pda-end', `${Math.max(8, end - 4)}px`);
  layer.style.setProperty('--pda-top', `${at.bottom - room.top + 6}px`);
  layer.style.setProperty('--pda-drop', `${at.bottom + 6}px`);
}
