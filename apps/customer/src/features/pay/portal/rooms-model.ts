import type { ReactNode } from 'react';
import type { MerchantAccessValue } from './access/MerchantAccess';
import type { PayBusinessAuthority } from './access/authority';
import type { PortalRoute } from './routes';

export type RoomContext = {
  authority: PayBusinessAuthority | null;
  access: MerchantAccessValue;
};
type RoomHeader = { title: string; purpose: string; action?: ReactNode };

export type RoomDef = {
  header(route: PortalRoute): RoomHeader;
  render(route: PortalRoute, ctx: RoomContext): ReactNode;
  here: string;
};
