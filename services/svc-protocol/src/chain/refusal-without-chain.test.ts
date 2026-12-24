import { describe, expect, it, vi } from 'vitest';
import type { Address } from 'viem';
import { ProtocolChain } from './client.js';
import { ChainUnavailableError } from './availability.js';
import { createProtocolRouter } from '../router.js';
import { SessionRelay } from '../session/relay.js';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { DEV_CHAIN_ID } from '../../scripts/dev-chain.js';

/** External: IANA assigns port 4 to nothing and no system hands it out, so no parallel test's server is ever on it. fetch() tries it, and refuses 1, 7 and 9 before it connects. */
const CLOSED_PORT = 4;

const FACTORY: Address = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512';
const IMPLEMENTATION: Address = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const ENTRYPOINT: Address = '0x0000000071727De22E5E9d8BAf0edAc6f37da032';
const ZERO: Address = '0x0000000000000000000000000000000000000000';

const anonymous = () =>
  createEdgeContext({ secret: 'a-refusal-suite-edge-secret-long-enough', serviceName: 'svc-protocol' })({
    headers: { 'x-intafaced-region': 'DE' },
    id: 'req-dead',
  });

function routerFor(chain: ProtocolChain) {
  return createProtocolRouter({
    chain,
    relay: new SessionRelay(),
    relayEnabled: () => true,
    ammFactoryAddress: () => ZERO,
  }).createCaller(anonymous());
}

describe('a chain id the service does not derive addresses for', () => {
  it('names both ids on the refusal and on status(), and leaves the endpoint out', async () => {
    const SECRET = 'fk_test_secret_key';
    const rpcUrl = `http://user:${SECRET}@127.0.0.1:${CLOSED_PORT}/v1/${SECRET}?apikey=fk_test_query_key`;
    const chain = new ProtocolChain({
      chainId: 1,
      rpcUrl,
      entryPoint: ENTRYPOINT,
      factory: FACTORY,
      implementation: IMPLEMENTATION,
    });
    vi.spyOn(chain.client, 'getChainId').mockResolvedValue(DEV_CHAIN_ID);

    const thrown = await chain.assertChainId().then(
      () => null,
      (err: unknown) => err,
    );
    expect(thrown).toBeInstanceOf(ChainUnavailableError);
    const refusal = thrown as ChainUnavailableError;
    expect(refusal.code).toBe('protocol.chain_id_mismatch');
    expect(refusal.expectedChainId).toBe(1);
    expect(refusal.actualChainId).toBe(DEV_CHAIN_ID);
    expect(refusal.message).toContain(String(DEV_CHAIN_ID));
    expect(refusal.message).toContain('chain 1');
    expect(refusal.message).toContain('never reach');
    expect(refusal.message).not.toContain(SECRET);
    expect(refusal.message).not.toContain('127.0.0.1');
    expect(refusal.message).not.toContain('SOCKET');
    expect(refusal.operatorDetail).toContain('http://127.0.0.1');
    expect(refusal.operatorDetail).not.toContain(SECRET);
    expect(refusal.operatorDetail).not.toContain('fk_test_query_key');

    const status = await chain.status();
    expect(status).toMatchObject({
      reachable: false,
      observedChainId: null,
      refusalCode: 'protocol.chain_id_mismatch',
      expectedChainId: 1,
      actualChainId: DEV_CHAIN_ID,
    });
    expect(status.reason).toContain(String(DEV_CHAIN_ID));
    expect(status.reason).toContain('chain 1');
    expect(status.reason).toContain('never reach');
    const body = JSON.stringify(status);
    expect(body).not.toContain(SECRET);
    expect(body).not.toContain('fk_test_query_key');
    expect(body).not.toContain('127.0.0.1');
    expect(body).not.toContain('SOCKET');
    expect(body).not.toContain('/v1/');

    const viaRouter = await routerFor(chain).chainStatus();
    expect(viaRouter).toMatchObject({ expectedChainId: 1, actualChainId: DEV_CHAIN_ID });
    expect(JSON.stringify(viaRouter)).not.toContain(SECRET);
    expect(JSON.stringify(viaRouter)).not.toContain('127.0.0.1');
  });
});
