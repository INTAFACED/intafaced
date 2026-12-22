import type { ReactNode } from 'react';
import type { PortalApi } from './api';
import type { MerchantAccessValue } from './access/MerchantAccess';
import type { PortalRoom, PortalRoute } from './routes';
import type { PayBusinessAuthority } from '../pay-api';
import type { StarterFee } from './schemas';

export type RoomContext = {
  portal: PortalApi;
  authority: PayBusinessAuthority | null;
  access: MerchantAccessValue;
  starterFee: StarterFee | null;
};
export type RoomHeader = { title: string; purpose: string; action?: ReactNode };

export type RoomDef = {
  header(route: PortalRoute): RoomHeader;
  render(route: PortalRoute, ctx: RoomContext): ReactNode;
  here?: string | ((route: PortalRoute) => string);
  withoutBusiness?: 'render' | ((ctx: RoomContext) => ReactNode);
  deskStart?: (ctx: RoomContext) => ReactNode;
  ownTitle?: true;
};
export type RoomTable = Partial<Record<PortalRoom, RoomDef>>;

export function mergeRooms(...tables: RoomTable[]): Record<PortalRoom, RoomDef> {
  const merged: Partial<Record<PortalRoom, RoomDef>> = {};
  for (const table of tables)
    for (const [room, def] of Object.entries(table) as [PortalRoom, RoomDef][]) {
      if (merged[room]) throw new Error(`Portal room registered twice: ${room}`);
      merged[room] = def;
    }
  return merged as Record<PortalRoom, RoomDef>;
}
