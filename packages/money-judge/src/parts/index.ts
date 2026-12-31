import type { PartKind } from '../part.js';
import { PEOPLE_PAY } from './people-pay.js';
import { WALLET_PROMISES } from './wallet-promises.js';

/** Every part of the app that a day can have. */
export const PARTS: Readonly<Record<string, PartKind>> = { 'people-pay': PEOPLE_PAY, 'wallet-promises': WALLET_PROMISES };
