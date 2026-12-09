import { describe, expect, it } from 'vitest';
import { createEdgeContext } from '@intafaced/contracts';
import { createProtocolRouter } from './router.js';
import type { ProtocolRouterDeps } from './router.js';

/**
 * THE MOUNT BOUNDARY, for svc-protocol.
 *
 * The context comes from `createEdgeContext` over real headers, as `index.ts`
 * builds it, rather than from a `Context` literal that would keep passing on a
 * service that trusted an unsigned header.
 *
 * Worth being precise about what is and is not being defended here, because
 * this service is `custodial: false` on the `protocol` plane and most of its
 * surface is permissionless by design (§22). The signature buys nothing on
 * chain — no principal, forged or genuine, can move a user's assets, since the
 * only thing that authorises on this plane is a signature from the user's own
 * key. What it defends is whose INTAFACED profile a row belongs to (the
 * embedded wallet, the venue wallet connection), and that is a question about
 * identity, not about custody.
 */

const SECRET = 'a-protocol-mount-test-edge-secret-length';
const CHAIN_ID = 31337;

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-protocol' });

/** No credentials of any kind — a caller who simply found the port. */
const anonymous = () => edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });

const ZERO = '0x0000000000000000000000000000000000000000';
const OWNER = '0x1111111111111111111111111111111111111111';

function stubDeps(overrides: Partial<Record<string, unknown>> = {}): ProtocolRouterDeps {
  return {
    chain: {
      config: { chainId: CHAIN_ID, factory: ZERO, implementation: ZERO },
      isDeployed: async () => false,
      genesisHash: async () => `0x${'e'.repeat(64)}` as const,
    },
    relay: {},
    relayEnabled: () => true,
    ammFactoryAddress: () => ZERO as `0x${string}`,
    swapSlippageBps: () => null,
    ...overrides,
  } as unknown as ProtocolRouterDeps;
}

/**
 * The blocklist gate keeps its own refusal through the v2 swap calls: a blocked token is FORBIDDEN /
 * `protocol.token_blocked`, as `PROTOCOL_AMM_PATHS` and `PROTOCOL_AMM_BUILD_SWAP_V2` declare, never a chain outage.
 */
describe('amm v2 calls naming a blocked token refuse protocol.token_blocked', () => {
  const BLOCKED = '0x7777777777777777777777777777777777777777';
  const OTHER = '0x6666666666666666666666666666666666666666';
  const api = createProtocolRouter(
    stubDeps({
      chain: { config: { chainId: CHAIN_ID, rpcUrl: 'http://localhost:8545', factory: ZERO, implementation: ZERO }, client: {} },
      swapSlippageBps: () => 100,
      swapV2: () => ({
        router: '0x2222222222222222222222222222222222222222',
        sovereignPermit: '0x3333333333333333333333333333333333333333',
        wrappedNative: '0x4444444444444444444444444444444444444444',
      }),
      compliance: {
        store: {},
        trustDesk: { blockedAmong: async (_chainId: number, tokens: readonly string[]) => tokens.filter((t) => t === BLOCKED) },
      },
    }),
  ).createCaller(anonymous());

  /** The refusal itself, caught, so a wrong code fails this test's own assertion. */
  const refusal = (call: Promise<unknown>) =>
    call.then(
      () => null,
      (err: unknown) => err,
    );

  it('amm.paths refuses FORBIDDEN / protocol.token_blocked', async () => {
    expect(
      await refusal(api.amm.paths({ tokenIn: OTHER, tokenOut: BLOCKED, kind: 'exact_in', amount: '1000', hops: 1, maxHops: null })),
    ).toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining(`protocol.token_blocked: ${BLOCKED}`) });
  });

  it('amm.buildSwapV2 refuses FORBIDDEN / protocol.token_blocked', async () => {
    expect(
      await refusal(
        api.amm.buildSwapV2({
          owner: OWNER,
          kind: 'exact_in',
          path: [OTHER, BLOCKED],
          pools: ['0x5555555555555555555555555555555555555555'],
          amount: '1000',
          slippageBps: 50,
          deadline: '1900000000',
          pull: 'allowance',
        }),
      ),
    ).toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining(`protocol.token_blocked: ${BLOCKED}`) });
  });
});
