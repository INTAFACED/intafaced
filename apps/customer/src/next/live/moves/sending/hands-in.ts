import { nextDoor } from '../../next-door';
import { answered, api, made, read, userId } from '../../services';
import { derive, has, perKey, type Answer } from '../../store';

/**
 * What our service hands in for a wallet that we made: which dollars, on which network. Null: nothing. Asked only where People pay runs, and kept for a minute,
 * because whoever pays asks the service itself.
 */
const handsInOf = perKey((user) =>
  read(
    `next-hands-in:${user}`,
    async (signal) => {
      const { overviewSchema } = await import('@intafaced/personal-pay-contract');
      const now = await api.read().scopedRest('people-pay', '/v1/overview', overviewSchema, { signal });
      if (!now.ok) return now;
      const { addresses, service, seesNetwork, chainId, token } = now.data.standing;
      const coin = addresses && service === 'on' && seesNetwork ? { chainId, token: token.toLowerCase() } : null;
      return { ok: true as const, data: { value: coin, asOf: new Date().toISOString() } };
    },
    60_000,
  ),
);
export const handsIn = derive((get): Answer<{ readonly chainId: number; readonly token: string; readonly owner: string } | null> => {
  const [user, own, rooms] = [get(userId), get(made)?.wallet?.address, get(nextDoor)];
  if (user === null || !own || rooms.is !== 'known' || !rooms.value.some((one) => one.name === 'people-pay')) return { value: null, at: 0 };
  const now = answered(get(handsInOf(user)));
  return has(now) ? { ...now, value: now.value && { ...now.value, owner: own.toLowerCase() } } : now;
});
type HandsIn = NonNullable<Extract<ReturnType<(typeof handsIn)['read']>, { value: unknown }>['value']>;
export const isHandedIn = (one: HandsIn | null, address: string, { chainId, token }: { chainId: number; token: string | null }): boolean =>
  one !== null && one.owner === address.toLowerCase() && one.chainId === chainId && one.token === token?.toLowerCase();
