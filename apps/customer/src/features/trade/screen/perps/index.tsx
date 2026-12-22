import { DeskTemplate } from '@intafaced/ui/lit/templates';
import type { ScreenProps } from '../../../../app/screen-types';
import { useSession } from '../../../session';
import { useVenueMode, type VenueMode } from '../../use-venue-mode';
import { VenueReconnecting } from '../../venue-loading';
import type { VenueMarketStates } from '../../../../data';
import { SignedOutVenueDesk, VenueFuturesDesk } from '../futures/VenueFuturesDesk';
import { PerpsFrame } from './PerpsFrame';
import type { DeskFrame } from '../futures/desk-parts';
import { DeskShell } from './DeskShell';
import { perpsCopy } from './copy';
import { keepOpening, openingText } from '../../../../app/desk-opening';
import { keepDeskOutline } from '../../../../app/desk-outline';
import { useEventListener, useWhenSet } from '../../../../shared/outside';
import { useLayoutsDesk } from './layouts-book';
import { openingOf } from './opening-charts';

const frameOf =
  (starter: 'summit' | 'trade'): DeskFrame =>
  (parts) => (
    <>
      <KeptForNextOpening symbol={parts.market.symbol} />
      <PerpsFrame {...parts} starter={starter} />
    </>
  );
const FRAMES = { summit: frameOf('summit'), trade: frameOf('trade') } as const;

export default function PerpsScreen({
  search,
  venue: readByOpener,
  starter = 'trade',
  signedOut,
}: ScreenProps & { starter?: 'summit' | 'trade'; venue?: VenueMode; signedOut?: VenueMarketStates }) {
  const frame = FRAMES[starter];
  const ownRead = useVenueMode(readByOpener !== undefined || signedOut !== undefined);
  const symbol = new URLSearchParams(search).get('symbol');
  if (signedOut)
    return (
      <DeskShell list="perps">
        {(opening) => <SignedOutVenueDesk states={signedOut} requested={symbol ?? opening} frame={frame} />}
      </DeskShell>
    );
  const venue = readByOpener ?? ownRead;
  return (
    <DeskShell
      list="perps"
      checking={venue.mode === 'checking'}
      off={venue.mode === 'off' ? <Off /> : undefined}
      waiting={<VenueReconnecting mode={venue} />}
    >
      {(opening) => (venue.mode === 'on' ? <VenueFuturesDesk mode={venue} symbol={symbol ?? opening} frame={frame} /> : null)}
    </DeskShell>
  );
}

function KeptForNextOpening({ symbol }: { symbol: string }) {
  const { userId } = useSession();
  const { layouts } = useLayoutsDesk();
  useWhenSet(openingText(openingOf(layouts, symbol, Date.now())), (text) => keepOpening(userId, text));
  useEventListener(window, 'pagehide', keepDeskOutline);
  return null;
}

function Off() {
  const { t } = perpsCopy.useCopy();
  const { userId } = useSession();
  return (
    <DeskTemplate
      title={t('Perpetuals')}
      mode="pro"
      instrument={null}
      chart={null}
      ticket={null}
      state={{
        kind: 'refused',
        refusal: userId
          ? { variant: 'refused', title: t('Off title'), body: t('Off body') }
          : {
              variant: 'refused',
              title: t('Off title'),
              body: t('Off body signed out'),
              action: { label: t('Sign in'), href: `/login?redirect=${encodeURIComponent(location.pathname + location.search)}` },
            },
      }}
    />
  );
}
