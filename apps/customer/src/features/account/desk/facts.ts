import { IDENTITY_LIST_SESSIONS } from '@intafaced/contracts/identity-list-sessions-procedures';
import { IDENTITY_WEBAUTHN_LIST } from '@intafaced/contracts/identity-webauthn-procedures';
import { callAs } from '../../../shared/api';
import { useResource, type Resource } from '../../../shared/resource';
import { useSession } from '../../session';
import { byFamily, type Device } from '../devices-api';
import { liveKeysOf, readDeveloperKeys } from '../developer-keys-api';
import { passkeysIn } from '../security-guards';
import { useVerificationLevel } from '../screen/hub';

const PASSKEY_WINDOW = 20;
const SESSION_WINDOW = 100;

type Count = { count: number; more: boolean } | null;

export type AccountFacts = {
  level: ReturnType<typeof useVerificationLevel>;
  passkeys: { resource: Resource<unknown>; reload: () => void; count: number | null };
  sessions: { resource: Resource<unknown>; reload: () => void; devices: Count; signIns: number | null; list: Device[] | null };
  keys: { resource: Resource<unknown>; reload: () => void; live: number | null; made: number | null };
};

export type RailFacts = {
  level: AccountFacts['level']['resource'];
  passkeys: number | null;
  keys: number | null;
};

function usePasskeys() {
  const { api, userId } = useSession();
  return useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_WEBAUTHN_LIST, { limit: PASSKEY_WINDOW }, passkeysIn(PASSKEY_WINDOW), { signal })
        : Promise.resolve({ ok: true as const, data: [] }),
    `account-hub-passkeys:${userId}`,
  );
}

function useKeys() {
  const { api, userId } = useSession();
  return useResource(
    (signal) =>
      userId ? readDeveloperKeys(api, signal) : Promise.resolve({ ok: true as const, data: { keys: [], cap: { limit: null, live: 0 } } }),
    `account-hub-keys:${userId}`,
  );
}

const passkeyCount = (passkeys: ReturnType<typeof usePasskeys>) =>
  passkeys.resource.status === 'ready' ? passkeys.resource.data.length : null;
const liveKeyCount = (keys: ReturnType<typeof useKeys>) =>
  keys.resource.status === 'ready' ? liveKeysOf(keys.resource.data.keys, Date.now()).length : null;

export const railFactsOf = (facts: AccountFacts): RailFacts => ({
  level: facts.level.resource,
  passkeys: facts.passkeys.count,
  keys: facts.keys.live,
});

export function useRailFacts(): RailFacts {
  const level = useVerificationLevel();
  const passkeys = usePasskeys();
  const keys = useKeys();
  return { level: level.resource, passkeys: passkeyCount(passkeys), keys: liveKeyCount(keys) };
}

export function useAccountFacts(level: ReturnType<typeof useVerificationLevel>): AccountFacts {
  const { api, userId } = useSession();
  const passkeys = usePasskeys();
  const sessions = useResource(
    (signal) =>
      userId
        ? api.call(IDENTITY_LIST_SESSIONS, { userId, limit: SESSION_WINDOW }, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `account-hub-sessions:${userId}`,
  );
  const keys = useKeys();
  const seats = sessions.resource.status === 'ready' && sessions.resource.data ? sessions.resource.data : null;
  const list = seats ? byFamily(seats.sessions) : null;
  const families = list ? list.length : null;
  return {
    level,
    passkeys: { ...passkeys, count: passkeyCount(passkeys) },
    sessions: {
      ...sessions,
      devices: families === null ? null : { count: families, more: Boolean(seats?.nextCursor) },
      signIns: seats ? seats.sessions.length : null,
      list,
    },
    keys: {
      ...keys,
      live: liveKeyCount(keys),
      made: keys.resource.status === 'ready' ? keys.resource.data.keys.length : null,
    },
  };
}
