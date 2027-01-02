import type { PartKind } from '../part.js';
import { GET_PAID } from './get-paid.js';
import { PEOPLE_PAY } from './people-pay.js';
import { WALLET_PROMISES } from './wallet-promises.js';

/** Every part of the app that a day can have. */
export const PARTS: Readonly<Record<string, PartKind>> = {
  'people-pay': PEOPLE_PAY,
  'get-paid': GET_PAID,
  'wallet-promises': WALLET_PROMISES,
};
