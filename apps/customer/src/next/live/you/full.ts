/** Account details and actions, loaded together on first use. */
import type { Live } from '../../plug';
import type { Person, PersonHere, Standing } from '../../plug/person';
import { all, derive, has, live, map, type Answer, type Get } from '../store';
import { readClosing } from './closing';
import { allowed, devices, endedAt, happened, hiddenMail, reach, security } from './facts';
import type { createPerson } from './index';
import type { createLetterList } from './letter-list';
import { createOrders } from './orders';
import { createReads } from './reads';
import { createLetters } from './replies';
import type { createSettings } from './settings';
import type { standingReads } from './standing';
import { tellingOf } from './preferences';
import { createTraders } from './traders';
import { createWallets } from './wallets';

type Account = Pick<
  Person,
  | 'me'
  | 'security'
  | 'reach'
  | 'devices'
  | 'happened'
  | 'keys'
  | 'telling'
  | 'traders'
  | 'letters'
  | 'closing'
  | 'before'
  | 'do'
  | 'prove'
  | 'again'
  | 'over'
> &
  Pick<PersonHere, 'can'>;

export function createFull(
  deps: Parameters<typeof createPerson>[0],
  shared: {
    status: ReturnType<typeof standingReads>;
    open: Live<Standing>;
    settings: ReturnType<typeof createSettings>;
    letters: ReturnType<typeof createLetterList>;
  },
): Account {
  const { api, userId, own, changed } = deps;
  const reads = createReads(own, api, () => userId.read(), shared.status);
  const mine = <T>(work: (get: Get) => Answer<T>): Live<T> => live<T>((get) => get(userId) ?? '', work);
  const secure = (get: Get) =>
    all(
      [
        get(reads.factors.now),
        get(reads.methods.now),
        get(reads.passkeys.now),
        get(reads.totp.now),
        get(reads.idle.now),
        get(reads.trusted.now),
        get(reads.reset.now),
      ] as const,
      (factors, methods, passkeys, totp, idle, trusted, reset) => ({ factors, methods, passkeys, totp, idle, trusted, reset }),
    );
  const facts = derive(secure);
  const orders = createOrders({
    api,
    settings: shared.settings.set,
    userId: () => userId.read(),
    reads,
    changed,
    standing() {
      const now = shared.open.read();
      return 'value' in now ? now.value : null;
    },
  });
  const wallets = createWallets({ ...deps, mine });
  const traders = createTraders({ trading: deps.trading, mine });
  return {
    me: mine((get) => {
      const id = get(userId) ?? '',
        mail = get(reads.methods.now);
      return map(get(reads.handle.now), (it) => ({
        id,
        handle: it.handle,
        handleChanges: it.changesLeft,
        findable: it.discoverable,
        name: null,
        email:
          has(mail) && mail.value.emailCode.address
            ? { shown: hiddenMail(mail.value.emailCode.address), proved: mail.value.emailCode.proved }
            : null,
        phone: null,
        invitedBy: null,
        since: 0,
      }));
    }),
    security: mine((get) => map(get(facts), security)),
    reach: mine((get) => all([get(facts), get(reads.freeze.now)] as const, (f, { frozen }) => reach(f, frozen))),
    devices: mine((get) => all([get(reads.sessions.now), get(reads.trusted.now)] as const, devices)),
    happened: mine((get) => map(get(reads.log.now), happened)),
    keys: mine((get) =>
      map(get(reads.keys.now), ({ keys, cap }) => ({
        list: keys.map((one) => ({
          id: one.id,
          name: one.name,
          for: one.kind === 'agent' ? ('agent' as const) : ('program' as const),
          starts: one.prefix,
          allows: allowed(one.scopes),
          addresses: one.ipAllowlist,
          signs: one.requireSignature,
          made: Date.parse(one.createdAt),
          ends: one.expiresAt ? Date.parse(one.expiresAt) : null,
          used: one.lastUsedAt ? Date.parse(one.lastUsedAt) : null,
          over: endedAt(one, Date.now()),
        })),
        most: cap.limit,
        permissions: [],
      })),
    ),
    telling: mine((get) => map(get(reads.told.now), tellingOf)),
    letters: createLetters(deps, shared.letters),
    ...orders,
    traders: traders.traders,
    async closing() {
      const now = reads.closing.now.read(),
        said = await readClosing(api(), has(now) ? now.value : null);
      orders.waits('waitDays' in said ? said.waitDays : null);
      return said;
    },
    before: (order) => traders.before(order) ?? orders.before(order),
    can: (what) =>
      orders.can(what) || (what === 'stop trading for me' && userId.read() !== null) || (wallets.does(what) && userId.read() !== null),
    do: (order) => wallets.order(order) ?? traders.order(order) ?? orders.do(order),
  };
}
