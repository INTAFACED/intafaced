import { testNetworksAllowed } from '@intafaced/config';
import type { IdentityEmbeddedWalletRoute } from '@intafaced/contracts/identity-embedded-wallet-procedures';

/**
 * Which accounts get their new wallet at the labelled TEST provider while a beta runs the owner's paid provider.
 * `walkers` is the email local-part prefix every automated walk signs up under; `ownerWalk` is the one walker account
 * opted in to the owner's provider, so a single walk can pass there before invites open. Both blank: every account goes
 * to the owner's provider, as before.
 */
export interface EmbeddedWalletRouteSetting {
  readonly walkers: string | null;
  readonly ownerWalk: string | null;
}

export const NO_WALLET_ROUTE: EmbeddedWalletRouteSetting = Object.freeze({ walkers: null, ownerWalk: null });

const TEST_VALUE = /^TEST:(.+)$/;

function testValue(setting: { name: string; raw: string | undefined; allowed: boolean; shape: RegExp }): string | null {
  const { name, allowed, shape } = setting;
  const value = setting.raw?.trim() ?? '';
  if (!value) return null;
  const inner = TEST_VALUE.exec(value)?.[1]?.trim().toLowerCase();
  if (inner === undefined) throw new Error(`${name} must be a TEST value (TEST:<value>). Refusing to boot.`);
  if (!allowed) throw new Error(`${name} is a TEST value, so only the local test stack or the beta posture may set it. Refusing to boot.`);
  if (!shape.test(inner)) throw new Error(`${name} is malformed. Refusing to boot.`);
  return inner;
}

/**
 * `IDENTITY_EMBEDDED_WALLET_WALKERS` (`TEST:<local-part prefix>`) and `IDENTITY_EMBEDDED_WALLET_OWNER_WALK`
 * (`TEST:<email>`), read once at boot from the raw env. A TEST value anywhere but the local test stack or the beta posture
 * refuses to boot; the opt-in without the walkers' prefix refuses too, since it would change nothing.
 */
export function embeddedWalletRouteFromSettings(
  walkersRaw: string | undefined,
  ownerWalkRaw: string | undefined,
  env: Record<string, string | undefined> = process.env,
): EmbeddedWalletRouteSetting {
  const allowed = testNetworksAllowed(env);
  const walkers = testValue({ name: 'IDENTITY_EMBEDDED_WALLET_WALKERS', raw: walkersRaw, allowed, shape: /^[a-z0-9][a-z0-9._-]{2,63}$/ });
  const ownerWalk = testValue({
    name: 'IDENTITY_EMBEDDED_WALLET_OWNER_WALK',
    raw: ownerWalkRaw,
    allowed,
    shape: /^[^\s@]{1,200}@[^\s@]{1,200}$/,
  });
  if (ownerWalk && !walkers)
    throw new Error('IDENTITY_EMBEDDED_WALLET_OWNER_WALK needs IDENTITY_EMBEDDED_WALLET_WALKERS beside it. Refusing to boot.');
  return { walkers, ownerWalk };
}

/**
 * Where the account with `email` gets its new wallet. With no walkers' prefix set, the owner's provider. With one, an
 * account whose email starts with it gets the TEST provider, except the one opted-in account; an account with no email
 * is no invited tester's, so it gets the TEST provider too.
 */
export function embeddedWalletRouteFor(setting: EmbeddedWalletRouteSetting, email: string | null): IdentityEmbeddedWalletRoute {
  if (!setting.walkers) return 'owner';
  const address = email?.trim().toLowerCase() ?? '';
  if (!address) return 'test';
  if (setting.ownerWalk && address === setting.ownerWalk) return 'owner';
  return address.startsWith(setting.walkers) ? 'test' : 'owner';
}
