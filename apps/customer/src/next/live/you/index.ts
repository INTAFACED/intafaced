/** The person's own part of the contract: how safe their account is, who is signed in, and what happened. What they can change comes later (`acts.ts`). */
import type { Live } from '../../plug';
import type { Person } from '../../plug/person';
import type { ApiClient } from '../../../shared/api';
import { all, derive, has, live, map, type Answer, type Get, type Store } from '../store';
import { allowed, devices, endedAt, happened, hiddenMail, reach, security, standing } from './facts';
import { createLetters } from './letters';
import { createReads, type MakeOwn } from './reads';
import { createTraders, type Trading } from './traders';
import { createWallets, type MadeBefore } from './wallets';

export function createPerson(deps: {
  api: () => ApiClient;
  userId: Store<string | null>;
  own: MakeOwn;
  /** What our service says about the wallet it made with them, and "look again". */
  said: Store<Answer<MadeBefore>>;
  readAgain(): void;
  settle(): Promise<void>;
  trading: Trading;
}) {
  const { api, userId, own } = deps;
  const reads = createReads(own, api, () => userId.read());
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
  const open = mine((get) =>
    all([get(reads.freeze.now), get(reads.broken.now)] as const, (freeze, broken) => {
      const closing = get(reads.closing.now);
      return standing(freeze, broken, null, has(closing) ? closing.value : null);
    }),
  );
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
    standing: open,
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
    letters: createLetters({ api, userId, own }),
    wallets: wallets.wallets,
    traders: traders.traders,
    /** What changing it needs of what was read here. */
    behind: { reads, walletOrder: wallets.order, endTrading: { before: traders.before, order: traders.order } },
  };
}
export type Whole = ReturnType<typeof createPerson>;
