import { Children, isValidElement, useMemo, type ReactElement, type ReactNode } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { useSession } from '../../session';
import { createPortalApi } from './api';
import { portalCopy } from './copy';
import { parsePortalRoute, type PortalRoute } from './routes';
import type { StarterFee } from './schemas';
import './portal.css';
import { ExactMoneyContext } from './presentation';
import { LayoutFrame } from './home-layout/Frame';
import { rooms } from './rooms';
import type { RoomContext } from './rooms-model';
import { DisabledAction, NoBusiness } from './access/NoBusiness';
import { NoBusinessDesk } from './access/NoBusinessDesk';
import { createBusinessPayApi, type BusinessPayApi, type PayBusinessAuthority } from '../pay-api';
import { headerActionReason } from './access/headerActions';
import { MerchantAccessProvider, useMerchantAccess } from './access/MerchantAccess';
import { RefusalOnceProvider } from './components';
import { authorityFromAccess } from './access/authority';
import { PortalHeadingContext } from './volt/heading';

export function MerchantPortal(props: { path: string; authority?: PayBusinessAuthority | null; starterFee?: StarterFee | null }) {
  return (
    <MerchantAccessProvider>
      <PortalRooms {...props} />
    </MerchantAccessProvider>
  );
}

function PortalRooms({
  path,
  authority = null,
  starterFee = null,
}: {
  path: string;
  authority?: PayBusinessAuthority | null;
  starterFee?: StarterFee | null;
}) {
  const { api, userId } = useSession();
  const portal = useMemo(() => createPortalApi(api, userId), [api, userId]);
  const access = useMerchantAccess();
  const effective = authority ?? authorityFromAccess(access.access, userId, access.sessionScopes);
  const pay = useMemo(() => createBusinessPayApi(api, userId, effective), [api, userId, effective]);
  const route = parsePortalRoute(path);
  if (!route) return null;
  return (
    <PortalPage
      route={route}
      pay={pay}
      ctx={{
        portal,
        authority: effective,
        access,
        starterFee,
      }}
    />
  );
}

const actionWords = (action: ReactNode): ReactNode =>
  isValidElement(action) ? Children.toArray((action as ReactElement<{ children?: ReactNode }>).props.children) : undefined;

function PortalPage({ route, ctx, pay = null }: { route: PortalRoute; ctx: RoomContext; pay?: BusinessPayApi | null }) {
  const room = rooms[route.room];
  const desk = useAppProduct() === 'desktop';
  const noBusiness = ctx.access.access.status === 'none' && room.withoutBusiness !== 'render';
  const deskStart = desk && noBusiness && typeof room.withoutBusiness !== 'function';
  const header = deskStart ? room.header(route) : null;
  const body = !noBusiness ? (
    room.render(route, ctx)
  ) : typeof room.withoutBusiness === 'function' ? (
    room.withoutBusiness(ctx)
  ) : header ? (
    <NoBusinessDesk room={route.room} title={header.title} purpose={header.purpose} action={actionWords(header.action)} />
  ) : (
    <NoBusiness />
  );
  return (
    <PortalFrame
      route={route}
      desk={noBusiness}
      ownTitle={deskStart || (!noBusiness && room.ownTitle === true)}
      actionOff={noBusiness}
      actionReason={noBusiness ? undefined : headerActionReason(route.room, ctx.access, pay)}
    >
      <RefusalOnceProvider>{body}</RefusalOnceProvider>
    </PortalFrame>
  );
}

export function PortalFrame({
  route,
  desk = false,
  actionOff = false,
  actionReason,
  ownTitle = false,
  children,
}: {
  route: PortalRoute;
  desk?: boolean;
  actionOff?: boolean;
  ownTitle?: boolean;
  actionReason?: string | null;
  children: ReactNode;
}) {
  portalCopy.useCopy();
  const room = rooms[route.room];
  const copy = room.header(route);
  const here = typeof room.here === 'function' ? room.here(route) : (room.here ?? `/pay/${route.room}`);
  const action = actionOff ? (
    <DisabledAction action={copy.action} />
  ) : actionReason ? (
    <DisabledAction action={copy.action} reason={actionReason} />
  ) : (
    copy.action
  );
  return (
    <LayoutFrame here={here} title={copy.title} purpose={copy.purpose} action={action} heading={!ownTitle} desk={desk}>
      <ExactMoneyContext.Provider
        value={Boolean(route.param || route.step) || route.room.endsWith('-new') || route.room === 'money-activity'}
      >
        <PortalHeadingContext.Provider value={ownTitle ? { title: copy.title, purpose: copy.purpose, action } : null}>
          {children}
        </PortalHeadingContext.Provider>
      </ExactMoneyContext.Provider>
    </LayoutFrame>
  );
}
