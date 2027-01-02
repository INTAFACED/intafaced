/** The checklist that went with each order, as our service keeps it for this person and the account that stands here. */
import { TRADE_CHECKS_AGO_MS, TRADE_CHECKS_KEEP, TRADE_CHECKS_LIST } from '@intafaced/contracts/trade-checks-procedures';
import { reloadVenueReads } from '../../features/trade/venue/shared-read';
import { checkedOf, type CheckKept } from '../base/trade-checks';
import type { Checked, TicksSent, TradeChecks } from '../plug/checks';
import type { Trade } from '../plug';
import * as account from './account';
import { asKnown } from './market';
import { isUnconnected } from './money/copied';
import { accountOf } from './money/months-kept';
import { everyTrade } from './money/rooms';
import { answered, api, owner, read, userId } from './services';
import { all, derive, kept, live, LOADING, map, perKey, type Answer } from './store';

const EVERY_MS = 5 * 60_000;
const AGAIN_MS = 15_000;
/** Once more after these. Then it is left out: the order went out either way. */
const TRIES_MS = [2_000, 15_000, 60_000];
const readKey = (whose: string) => `next-checks:${whose}`;
const accountIn = (whose: string) => whose.slice(whose.indexOf(' ') + 1);

const lists = perKey((whose) =>
  read<{ value: readonly CheckKept[]; asOf: string }>(
    readKey(whose),
    async (signal) => {
      const page = await api.read().call(TRADE_CHECKS_LIST, { account: accountIn(whose) }, { signal });
      if (!page.ok) return page;
      const value = page.data.checks.map(({ market, open, at }) => ({ market, open, at: Date.parse(at) }));
      return { ok: true, data: { value, asOf: new Date().toISOString() } };
    },
    EVERY_MS,
    undefined,
    AGAIN_MS,
  ),
);
/** The person and the account. */
const whose = derive((get): string | null => {
  const [user, { address }] = [get(userId), get(owner)];
  const one = user === null || address === null ? null : accountOf(get, address);
  return one === null ? null : `${user} ${one}`;
});
const placed = kept(({ checks, trades }: { checks: readonly CheckKept[]; trades: readonly Trade[] }) => checkedOf(checks, trades));
const NONE: Checked = new Map();

const checked = live<Checked>(account.whose, (get): Answer<Checked> => {
  if (get(userId) === null) return { value: NONE, at: Date.now() };
  const one = get(whose);
  if (one === null) return isUnconnected(get) ? { value: NONE, at: Date.now() } : LOADING;
  const now = answered(get(lists(one)));
  // Every trade there ever was is a long list, so it is asked for only where a checklist waits for its trade.
  if ('value' in now && !now.value.length) return map(now, () => NONE);
  return all([now, asKnown(get(everyTrade))], (checks, trades) => placed({ checks, trades }));
});

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
async function send(one: string, { at, ...sent }: TicksSent): Promise<void> {
  for (const next of [...TRIES_MS, null]) {
    // Another account by now: this one's list is no business of whoever is here.
    if (whose.read() !== one) return;
    const agoMs = Math.max(0, Date.now() - at);
    if (agoMs > TRADE_CHECKS_AGO_MS) return;
    const done = await api
      .read()
      .call(TRADE_CHECKS_KEEP, {
        id: sent.id,
        account: accountIn(one),
        market: sent.market,
        ticked: [...sent.ticked],
        open: [...sent.open],
        agoMs,
      })
      .catch(() => null);
    if (done?.ok) return reloadVenueReads(readKey(one));
    if (next === null) return;
    await wait(next);
  }
}
export const checks: TradeChecks = {
  read: checked,
  keep(sent) {
    const one = whose.read();
    if (one !== null) void send(one, sent);
  },
};
