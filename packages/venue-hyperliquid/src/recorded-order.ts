import fs from 'node:fs';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { UserVenueAccount } from '@intafaced/venue-contracts';
import { HL_TESTNET_VENUE_ID } from './core.js';
import { parseRecording, type HlRecording } from './recorded.js';

export const RECORDED_ORDER_NOW_MS = Date.UTC(2026, 10, 23, 12, 0, 0);

export const recordedOrderKey = privateKeyToAccount(keccak256(toHex('intafaced TEST hl-recorded order owner')));

export const RECORDED_ORDER_ACCOUNT: UserVenueAccount = {
  venueId: HL_TESTNET_VENUE_ID,
  owner: recordedOrderKey.address.toLowerCase(),
  subAccount: null,
};

export function loadOrderRecording(): HlRecording {
  const raw: unknown = JSON.parse(fs.readFileSync(new URL('../recordings/order-btc-perp.json', import.meta.url), 'utf8'));
  return parseRecording(raw);
}
