import type { RoomDef } from './rooms-model';
import type { PortalRoom } from './routes';
import { developersRooms } from './settings/developers/rooms';

export const rooms: Record<PortalRoom, RoomDef> = developersRooms;
