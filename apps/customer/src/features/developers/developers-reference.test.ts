import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { developerFiles } from './developers-files';
import { AUTH_REQUIRED, CALL_COST, REST_REFERENCE, ROUTE_WORDS, STREAM_DOOR_PATH, STREAM_REFERENCE, routeLine, scopesOf, signedOutOf } from './developers-reference';
import { SERVED_ROUTES } from './served-routes.generated';
import {
  declarationKey,
  isRouteSource,
  tradeDeclarations as parseTradeDeclarations,
} from '../../../../../services/svc-trade/src/route-declarations.test-harness';
import { declaredRoutes } from '../../../../../tooling/ci/published-routes.mjs';

const repo = (path: string) => readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8');

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));

const tradeDeclarations = () => declaredRoutes(REPO, { isRouteSource, tradeDeclarations: parseTradeDeclarations });

describe('the published route list matches what the services really mount', () => {
  const contract = repo('packages/exchange-contract/src/api.ts');


  it('publishes every /api/v1 route svc-trade declares, each once, with the access and scopes its registration declares', () => {
    const declared = tradeDeclarations();
    for (const route of declared) expect(route.path, `${route.method} ${route.path} in ${route.file}`).toMatch(/^\/api\/v1\//);
    expect([...SERVED_ROUTES], 'served-routes.generated.ts is stale: run node tooling/ci/published-routes.mjs --write').toEqual(
      [...new Set(declared.map(declarationKey))].sort(),
    );
    const ours = REST_REFERENCE.map((route) => declarationKey({ ...route, scopes: scopesOf(route) }));
    expect(new Set(ours).size).toBe(ours.length);
    expect([...ours].sort()).toEqual([...SERVED_ROUTES]);
  });

  it('words every served route once, and words no route svc-trade does not serve', () => {
    const served = new Set(SERVED_ROUTES.map((line) => line.split(' ').slice(0, 2).join(' ')));
    const worded = ROUTE_WORDS.map(routeLine);
    expect(new Set(worded).size, 'a route worded twice in ROUTE_WORDS').toBe(worded.length);
    expect(
      [...served].filter((line) => !worded.includes(line)),
      'served with no words: give each its name, product and summary in ROUTE_WORDS (developers-reference.ts)',
    ).toEqual([]);
    expect(
      worded.filter((line) => !served.has(line)),
      'worded but not served: remove its row from ROUTE_WORDS',
    ).toEqual([]);
  });



  it('lists every channel svc-ws serves, door by door, each once, with its privacy and its door path', () => {
    const served = (file: string, name: string) => {
      const match = new RegExp(`export const ${name}\\b[^=]*= (\\[[^\\]]*\\]|'[^']*')`).exec(repo(`services/svc-ws/src/${file}`));
      expect(match, `${name} in ${file}`).not.toBeNull();
      return [...match![1]!.matchAll(/'([^']+)'/g)].map((quoted) => quoted[1]!);
    };
    const marketPath = served('ws/gateway.ts', 'STREAM_PATH')[0];
    const doors = {
      market: { channels: served('ws/gateway.ts', 'STREAM_CHANNELS'), path: marketPath, private: false },
      mux: {
        channels: [...served('mux/protocol.ts', 'MUX_CHANNELS'), ...served('mux/protocol.ts', 'FUTURES_MARK_PREFIX')],
        path: marketPath,
        private: false,
      },
      private: {
        channels: served('private/gateway.ts', 'PRIVATE_CHANNELS'),
        path: served('private/gateway.ts', 'PRIVATE_STREAM_PATH')[0],
        private: true,
      },
      'drop-copy': {
        channels: served('drop-copy/hub.ts', 'DROP_COPY_CHANNEL'),
        path: served('drop-copy/gateway.ts', 'DROP_COPY_STREAM_PATH')[0],
        private: true,
      },
    };
    const expected = Object.entries(doors).flatMap(([door, entry]) =>
      entry.channels.map((channel) => ({ door, channel, private: entry.private })),
    );
    expect(expected).toHaveLength(12);
    expect(STREAM_REFERENCE.map(({ door, channel, private: isPrivate }) => ({ door, channel, private: isPrivate }))).toEqual(expected);
    expect(STREAM_DOOR_PATH).toEqual(Object.fromEntries(Object.entries(doors).map(([door, entry]) => [door, entry.path])));
    const products = /export const STREAM_PRODUCTS\b[^=]*= \{([^}]*)\}/.exec(repo('services/svc-ws/src/stream-inventory.ts'));
    expect(products, 'STREAM_PRODUCTS in stream-inventory.ts').not.toBeNull();
    const productOf = Object.fromEntries([...products![1]!.matchAll(/'([^']+)': '([^']+)'/g)].map((m) => [m[1]!, m[2]!]));
    expect(Object.keys(productOf)).toEqual(expected.map(({ door, channel }) => `${door} ${channel}`));
    expect(STREAM_REFERENCE.map(({ door, channel, product }) => `${door} ${channel} ${product}`)).toEqual(
      Object.entries(productOf).map(([key, product]) => `${key} ${product}`),
    );
  });

  it('states the scope rule and the call cost the edge enforces, and reads the signing window from identity', () => {
    const gateway = repo('services/svc-edge/src/gateway-plane.ts');
    expect(gateway).toMatch(/const write = verb !== 'GET' && verb !== 'HEAD' && verb !== 'OPTIONS';/);
    expect(gateway).toMatch(/if \(door === 'trade'\) return write \? 'trade:write' : 'trade:read';/);
    expect(gateway).toContain("PERMISSION_TABLE_DOCS = '/developers/permissions'");
    expect(repo('services/svc-edge/src/hardening.ts')).toContain(`export const EDGE_RATE_COST = ${CALL_COST} as const;`);
    expect(repo('services/svc-identity/src/auth/api-key-request-sign.ts')).not.toMatch(/REQUEST_SIGN_WINDOW_SECONDS = \d/);
    expect(repo('apps/customer/src/features/developers/developers-signing.ts')).toContain('IDENTITY_REQUEST_SIGNING_POLICY');
    expect(repo('apps/customer/src/features/developers/developers-reference.ts')).not.toMatch(/WINDOW_SECONDS = \d/);
  });

});

describe('the machine-readable files', () => {



  it("the grid bot and algo routes answer signed out as svc-trade's requirePrincipal does: 401 auth.required", () => {
    const routes = REST_REFERENCE.filter((r) => /^\/api\/v1\/(bots\/grid|algo)(\/|$)/.test(r.path));
    expect(routes.map((r) => r.name)).toHaveLength(14);
    for (const route of routes) expect(signedOutOf(route), route.name).toEqual(AUTH_REQUIRED);
  });



  const files = developerFiles();


});
