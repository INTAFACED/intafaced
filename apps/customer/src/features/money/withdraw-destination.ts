import { useDebouncedValue } from '../../shared/use-debounced';
import { held, useResource } from '../../shared/resource';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { PAY_WITHDRAWAL_DESTINATION } from '@intafaced/contracts/pay-withdrawal-procedures';
import { useSession } from '../session';

export const INTERNAL_RAIL = 'internal';

export type WithdrawDestination = ProcedureOutput<typeof PAY_WITHDRAWAL_DESTINATION>;

export type DestinationRead = { state: 'idle' } | { state: 'checking' } | { state: 'failed' } | ({ state: 'known' } & WithdrawDestination);

const ADDRESS_LIKE = /^\S{8,256}$/;

export function useWithdrawDestination(address: string): DestinationRead {
  const { api } = useSession();
  const ref = address.trim();
  const whole = ADDRESS_LIKE.test(ref);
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
