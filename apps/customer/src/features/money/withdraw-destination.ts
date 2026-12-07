import { useDebouncedValue } from '../../shared/use-debounced';
import { held, useResource } from '../../shared/resource';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { PAY_WITHDRAWAL_DESTINATION } from '@intafaced/contracts/pay-withdrawal-procedures';
import { useSession } from '../session';

/** The rail svc-pay records for a send to another account's platform address (W-withdraw-14). */
export const INTERNAL_RAIL = 'internal';

/** svc-pay `withdrawal.destination`, by its record: where an address leads. It never names the other account. */
export type WithdrawDestination = ProcedureOutput<typeof PAY_WITHDRAWAL_DESTINATION>;

export type DestinationRead = { state: 'idle' } | { state: 'checking' } | { state: 'failed' } | ({ state: 'known' } & WithdrawDestination);

/** Something an address could be: a run of 8 to 256 characters with no space. Shorter text is still being typed. */
const ADDRESS_LIKE = /^\S{8,256}$/;

/**
 * Asks svc-pay where a typed wallet address leads, once it looks like an address (8 to 256 characters, no space): another
 * INTAFACED account (the send settles inside, at once, with no network fee), one of the person's own addresses (refused as a
 * send to yourself), a platform address that cannot take a transfer now, or somewhere outside. Anything else is `idle`.
 */
export function useWithdrawDestination(address: string): DestinationRead {
  const { api } = useSession();
  const ref = address.trim();
  const whole = ADDRESS_LIKE.test(ref);
  // A short pause, so a pasted address is asked about once and typing does not ask on every key.
  const asked = useDebouncedValue(ref, 250);
  const askable = ADDRESS_LIKE.test(asked);
  const read = useResource(
    (signal) =>
      askable ? api.call(PAY_WITHDRAWAL_DESTINATION, { destination: { kind: 'crypto', ref: asked } }, { signal }) : held<never>(),
    `withdraw-destination:${askable}:${asked}`,
  );
  if (!whole) return { state: 'idle' };
  if (asked !== ref || read.resource.status === 'loading') return { state: 'checking' };
  return read.resource.status === 'ready' ? { state: 'known', ...read.resource.data } : { state: 'failed' };
}
