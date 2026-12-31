import { mac, type Keys } from './wires.js';

/** A signed-in person, as the front door tells it to a service. */
export function asPerson({ edge }: Keys, user: string): Record<string, string> {
  const said = JSON.stringify({
    sub: user,
    scopes: ['bank:read', 'bank:write'],
    tier: 'full',
    mfa: true,
    sid: '99999999-9999-4999-8999-999999999999',
    userId: user,
    expiresAt: '2099-01-01T00:00:00.000Z',
  });
  return {
    'x-intafaced-principal': said,
    'x-intafaced-principal-sig': mac(edge, `${said}\nregion=DE`),
    'x-intafaced-region': 'DE',
  };
}
