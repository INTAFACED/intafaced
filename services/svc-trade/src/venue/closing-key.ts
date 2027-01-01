import { keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { isSessionKeyName } from '@intafaced/contracts/trade-venue-door';
import { closesAtOnce, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';

/** So long somebody whose account is frozen can close trades on one confirmation of their wallet. */
export const CLOSING_KEY_MS = 5 * 60_000;

/** What such a key signs: one order that only closes, at once, or that waiting orders are taken back. */
export const onlyCloses = (intent: VenueIntent): boolean =>
  intent.kind === 'cancel_order' || intent.kind === 'cancel_orders' || closesAtOnce(intent);

interface Whose {
  readonly userId: string;
  readonly account: UserVenueAccount;
  readonly validUntil: Date;
}

/**
 * The key that closes a trade while its person's account is frozen, at an exchange that takes no order from the wallet itself. The exchange can't be told
 * that a key only closes, so no browser ever holds this one: our service makes it, signs with it only what `onlyCloses`, and it ends by itself within
 * minutes. It is worked out from whose it is and when it ends, so an approval that carries another address or another end is no approval of it.
 */
export function closingKey(seed: string, { userId, account, validUntil }: Whose): PrivateKeyAccount {
  if (seed.trim() === '') throw new Error('closing key seed is blank');
  const whose = [userId, account.venueId, account.owner.toLowerCase(), String(validUntil.getTime())];
  return privateKeyToAccount(keccak256(toHex(['intafaced closing key', seed, ...whose].join('\u0000'))));
}

/** The key that this permission is for, where it is one of these. Null for every other permission. */
export function closingKeyOf(seed: string, userId: string, account: UserVenueAccount, intent: VenueIntent): PrivateKeyAccount | null {
  if (seed.trim() === '' || intent.kind !== 'approve_agent' || intent.validUntil === null || account.subAccount !== null) return null;
  if (!isSessionKeyName(intent.agentName)) return null;
  const key = closingKey(seed, { userId, account, validUntil: intent.validUntil });
  return key.address.toLowerCase() === intent.agentAddress.toLowerCase() ? key : null;
}

/** Whether a permission that is given now ends within those minutes. One made ready earlier, for longer, never does. */
export const endsSoon = (validUntil: Date | null, now: Date): boolean =>
  validUntil !== null && validUntil > now && validUntil.getTime() - now.getTime() <= CLOSING_KEY_MS;
