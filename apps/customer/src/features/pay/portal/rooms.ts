import { mergeRooms } from './rooms-model';
import { catalogRooms } from './catalog/rooms';
import { moneyRooms } from './money/rooms';
import { paymentsRooms } from './payments/rooms';
import { settingsRooms } from './settings/rooms';

export const rooms = mergeRooms(moneyRooms, paymentsRooms, settingsRooms, catalogRooms);
