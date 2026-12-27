/**
 * NOT FOR MAIN. For the try link only: our services can't answer about groups yet. The invitation is one that svc-partner-desk made on its own
 * exchange, for a group nobody is in; what a trade costs is read live from the exchange the app trades on. Who joined is remembered in this browser.
 */
import { venuePublicFeesSchema } from '@intafaced/contracts/trade-venue-door';
import type { GroupInvite } from '@intafaced/contracts/trade-venue-groups';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { min, mul, sub } from '../../base/dec';
import type { GroupDoor } from './door';

/** As the service answered on 27 December: 0.025% at most, and 60% of what is paid goes to the leader. */
const MADE = { code: 'F3VgSKeCTZf1anc5', name: 'Night desk', ledBy: '@nightdesk', version: 1, mostBps: '2.5', leaders: '0.6' };
const KEPT = 'if.try.group';

export function exampleDoor(api: () => ApiClient): GroupDoor {
  const invite = async (code: string): Promise<ApiResult<{ invite: GroupInvite | null }>> => {
    if (code !== MADE.code) return { ok: true, data: { invite: null } };
    const fees = await api().rest('/venue/fees', venuePublicFeesSchema);
    if (!fees.ok) return fees;
    const btc = fees.data.value.markets.find((m) => m.symbol === 'BTC-PERP');
    if (!btc?.takerFeeBps.known || !btc.builderFeeBps.known)
      return { ok: false, reason: 'invalid_response', message: 'The exchange’s fee can’t be read right now.' };
    // As `withLeadersPart` in svc-trade does it: never above our own fee, and the leader's part is taken out of that.
    const fee = min(btc.builderFeeBps.value, MADE.mostBps),
      leaderBps = mul(fee, MADE.leaders, 'floor');
    const { code: is, name, ledBy, version } = MADE;
    return {
      ok: true,
      data: {
        invite: {
          code: is,
          name,
          ledBy,
          version,
          cost: { exchangeBps: btc.takerFeeBps.value, leaderBps, appBps: sub(fee, leaderBps), mostBps: btc.builderFeeBps.value },
        },
      },
    };
  };
  const mine = async (owner: string): Promise<ApiResult<{ group: GroupInvite | null }>> => {
    const code = localStorage.getItem(`${KEPT}.${owner}`);
    if (!code) return { ok: true, data: { group: null } };
    const said = await invite(code);
    return said.ok ? { ok: true, data: { group: said.data.invite } } : said;
  };
  return {
    invite,
    mine,
    join: (owner, { code }) => {
      localStorage.setItem(`${KEPT}.${owner}`, code);
      return mine(owner);
    },
    leave: (owner, code) => {
      if (localStorage.getItem(`${KEPT}.${owner}`) === code) localStorage.removeItem(`${KEPT}.${owner}`);
      return mine(owner);
    },
  };
}
