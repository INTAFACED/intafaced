/**
 * What our service hands in for somebody and pays the network for, and the one place that knows where a wallet they brought has to be read and sent through us.
 * That is so on the network behind the practice exchange alone: a wallet of their own finds another network under the same number, where none of it lies.
 */
import { answered, api, madeWallet, owner, read, userId, venueSays } from '../../services';
import { derive, has, perKey, type Answer, type Get } from '../../store';
import { nextDoor } from '../../next-door';

/** Which dollars, on which network, and for whom: the wallet we made, and the one they brought if it goes this way. */
export interface HandsIn {
  readonly chainId: number;
  readonly token: string;
  readonly owner: string;
  readonly brought: string | null;
}
/** Null: nothing. Asked only where People pay runs, and kept for a minute, because whoever pays asks the service itself. */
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
const madeNow = (get: Get, user: string) => get(madeWallet(user)).data?.value ?? null;
/** The open wallet, where it isn't one that we made. */
function broughtNow(get: Get, user: string): string | null {
  const [{ address }, now] = [get(owner), madeNow(get, user)];
  const ours = [now?.wallet, now?.first?.wallet].some((one) => one?.address.toLowerCase() === address);
  return address === null || now === null || ours ? null : address;
}
export const handsIn = derive((get): Answer<HandsIn | null> => {
  const [user, rooms] = [get(userId), get(nextDoor)];
  const own = user === null ? undefined : madeNow(get, user)?.wallet?.address;
  if (user === null || !own || rooms.is !== 'known' || !rooms.value.some((one) => one.name === 'people-pay')) return { value: null, at: 0 };
  const now = answered(get(handsInOf(user)));
  if (!has(now) || now.value === null) return now as Answer<null>;
  const says = get(venueSays);
  const isPlay = has(says) && says.value?.venue.practice === true && says.value.chainId === now.value.chainId;
  return { ...now, value: { ...now.value, owner: own.toLowerCase(), brought: isPlay ? broughtNow(get, user) : null } };
});
export const isHandedIn = (one: HandsIn | null, address: string, { chainId, token }: { chainId: number; token: string | null }): boolean =>
  one !== null &&
  (one.owner === address.toLowerCase() || one.brought === address.toLowerCase()) &&
  one.chainId === chainId &&
  one.token === token?.toLowerCase();

/** Whether that wallet, which they brought, is read and sent for by us there. `loading` only where it can be so and isn't known yet. */
export function goesThroughUs(get: Get, address: string, chainId: number): boolean | 'loading' {
  const says = get(venueSays);
  if (!has(says) || says.value?.venue.practice !== true || says.value.chainId !== chainId) return false;
  const user = get(userId);
  if (user === null) return false;
  const { data, failure } = get(madeWallet(user));
  if (!data) return failure ? false : 'loading';
  // our service reads and hands in only for whoever has a wallet that we made
  const { wallet, first } = data.value;
  if (!wallet || [wallet, first?.wallet].some((one) => one?.address.toLowerCase() === address.toLowerCase())) return false;
  const [now, rooms] = [get(handsIn), get(nextDoor)];
  if (rooms.is === 'loading' || (!has(now) && now.missing === 'loading')) return 'loading';
  return has(now) && now.value?.brought === address.toLowerCase() && now.value.chainId === chainId;
}
/** The same into their own places. One that we made pays there itself, because its payment says which account it is for. */
export const isHandedInHome = (one: HandsIn | null, address: string, coin: { chainId: number; token: string | null }): boolean =>
  one?.brought === address.toLowerCase() && isHandedIn(one, address, coin);
