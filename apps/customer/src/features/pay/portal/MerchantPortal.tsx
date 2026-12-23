import { Children, isValidElement, type ReactNode } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { useSession } from '../../session';
import { portalCopy } from './copy';
import type { PortalRoute } from './routes';
import './portal.css';
import { LayoutFrame } from './home-layout/Frame';
import { rooms } from './rooms';
import type { RoomContext } from './rooms-model';
import { DisabledAction, NoBusiness } from './access/NoBusiness';
import { NoBusinessDesk } from './access/NoBusinessDesk';
import { MerchantAccessProvider, useMerchantAccess } from './access/MerchantAccess';
import { RefusalOnceProvider } from './components';
import { authorityFromAccess } from './access/authority';
import { PortalHeadingContext } from './volt/heading';

export function MerchantPortal({ route }: { route: PortalRoute }) {
  return (
    <MerchantAccessProvider>
      <PortalRooms route={route} />
    </MerchantAccessProvider>
  );
}

function PortalRooms({ route }: { route: PortalRoute }) {
  const { userId } = useSession();
  const access = useMerchantAccess();
  return <PortalPage route={route} ctx={{ authority: authorityFromAccess(access.access, userId, access.sessionScopes), access }} />;
}

const actionWords = (action: ReactNode): ReactNode =>
  isValidElement<{ children?: ReactNode }>(action) ? Children.toArray(action.props.children) : undefined;

function PortalPage({ route, ctx }: { route: PortalRoute; ctx: RoomContext }) {
  const room = rooms[route.room];
  const desk = useAppProduct() === 'desktop';
  const noBusiness = ctx.access.access.status === 'none';
  const deskStart = desk && noBusiness;
  const header = deskStart ? room.header(route) : null;
  const body = !noBusiness ? (
    room.render(route, ctx)
  ) : header ? (
    <NoBusinessDesk room={route.room} title={header.title} purpose={header.purpose} action={actionWords(header.action)} />
  ) : (
    <NoBusiness />
  );
  return (
    <PortalFrame route={route} desk={noBusiness} ownTitle={deskStart || !noBusiness} actionOff={noBusiness}>
      <RefusalOnceProvider>{body}</RefusalOnceProvider>
    </PortalFrame>
  );
}

function PortalFrame({
  route,
  desk,
  actionOff,
  ownTitle,
  children,
}: {
  route: PortalRoute;
  desk: boolean;
  actionOff: boolean;
  ownTitle: boolean;
  children: ReactNode;
}) {
  portalCopy.useCopy();
  const room = rooms[route.room];
  const copy = room.header(route);
  const action = actionOff ? <DisabledAction action={copy.action} /> : copy.action;
  return (
    <LayoutFrame here={room.here} title={copy.title} purpose={copy.purpose} action={action} heading={!ownTitle} desk={desk}>
      <PortalHeadingContext.Provider value={ownTitle ? { title: copy.title, purpose: copy.purpose, action } : null}>
        {children}
      </PortalHeadingContext.Provider>
    </LayoutFrame>
  );
}
