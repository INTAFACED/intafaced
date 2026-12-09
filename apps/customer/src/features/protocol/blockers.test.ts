import { describe, expect, it } from 'vitest';
import { blockersFor, networkLabel, PROTOCOL_ACTIONS, INTACHAIN_P1_GO, type ProtocolSnapshot } from './blockers';
import { protocolCopy } from './copy';
import type { ChainStatus, IndexerStatus } from './api';

const chain: ChainStatus = {
  reachable: true,
  configuredChainId: 84532,
  observedChainId: 84532,
  blockNumber: '100',
  suiteConfigured: true,
  suiteDeployed: true,
  tokenFactoryConfigured: true,
  tokenFactoryDeployed: true,
  refusalCode: null,
  reason: null,
  usable: true,
  launchUsable: true,
};
const indexer: IndexerStatus = {
  chainId: 84532,
  chainSource: 'evm',
  indexedHeight: 90,
  finalityDepth: 12,
  finalizedHeight: 78,
  ingestEnabled: true,
  halted: null,
  behindBy: 10,
  lastError: null,
  chain: null,
  clob: { live: true, kind: 'sovereign-venue' },
};
/** svc-dex's health answer as it ships (internal book off, no external venue), with the AMM venue wired or not. */
const dexHealth = (ammVenueWired: boolean) =>
  ({
    ok: true,
    service: 'svc-dex',
    serviceHoldsBalances: false,
    internalBook: { enabled: false, amm: false },
    ammVenueWired,
    externalVenueWired: false,
    bestEx: { ok: true, claimed: false },
  }) as const;
const healthy: ProtocolSnapshot = {
  chain: { status: 'ok', data: chain },
  audit: {
    status: 'ok',
    data: { id: 'x', kind: 'internal', packagePath: 'p', artifactHash: '0x0', signedBy: null, signedAt: null, audited: false },
  },
  indexer: { status: 'ok', data: indexer },
  dex: { status: 'ok', data: dexHealth(true) },
  health: { status: 'ok', data: { relayEnabled: true, factoryConfigured: true } },
};
const down = { status: 'down', reason: 'unreachable', message: 'The service could not be reached.' } as const;
const codes = (snapshot: ProtocolSnapshot, action: (typeof PROTOCOL_ACTIONS)[number]) => blockersFor(action, snapshot).map((b) => b.code);
const en = protocolCopy.forLocale('en');

describe('Protocol blocker mapping', () => {
  it('records the P1 GO (D-134), so the constant is true', () => {
    expect(INTACHAIN_P1_GO).toBe(true);
  });

  it('puts the P1 GO first for INTACHAIN-native actions only when no GO is recorded, and never for Base actions', () => {
    for (const action of ['bridge', 'stake', 'unstake'] as const) {
      expect(blockersFor(action, healthy, false)[0]?.code, action).toBe('p1_go');
      expect(codes(healthy, action), action).not.toContain('p1_go');
    }
    expect(codes(healthy, 'bridge')[0]).toBe('no_bridge_service');
    expect(codes(healthy, 'stake')[0]).toBe('no_chain_service');
    for (const action of ['swap', 'addLiquidity', 'smartAccount', 'launchToken'] as const)
      expect(codes(healthy, action)).not.toContain('p1_go');
    expect(codes(healthy, 'bridge')).toContain('no_bridge_service');
    expect(codes(healthy, 'stake')).toContain('no_chain_service');
  });

  it('names an unreachable service instead of guessing', () => {
    const found = blockersFor('swap', { ...healthy, chain: down });
    expect(found[0]).toMatchObject({
      code: 'source_no_reply',
      params: { source: 'network status', service: 'Protocol' },
    });
    expect(`Blocked: ${en.t(found[0]!.key, found[0]!.params)}`).toBe(
      'Blocked: network status unknown — the Protocol service didn’t answer.',
    );
  });

  it('treats a loading source as not yet confirmed, not as cleared', () => {
    const found = blockersFor('smartAccount', { ...healthy, health: { status: 'loading' } });
    const checking = found.find((b) => b.code === 'source_checking');
    expect(checking?.params.source).toBe('service health');
    expect(en.t(checking!.key, checking!.params)).toBe('still checking service health.');
  });

  it('orders chain, contracts, relay, venue and finality blockers as the audit lists them', () => {
    const broken: ProtocolSnapshot = {
      ...healthy,
      chain: { status: 'ok', data: { ...chain, reachable: false, reason: 'rpc timeout', suiteDeployed: false } },
      indexer: { status: 'ok', data: { ...indexer, finalizedHeight: null, clob: { live: false, kind: 'fixture' } } },
    };
    expect(codes(broken, 'swap')).toEqual([
      'chain_unreachable',
      'venue_not_live',
      'finality_unset',
      'no_execution_path',
      'not_audited',
      'network_label',
    ]);
    expect(blockersFor('swap', broken)[0]!.params.reason).toBe('The network gave no usable answer.');
    expect(blockersFor('swap', broken)[1]!.params.kind).toBe('fixture');
  });
});

describe('Network label and copy honesty', () => {
  it('labels 84532 as the Base Sepolia test network, not INTACHAIN', () => {
    const label = networkLabel(84532);
    expect(label.name).toBe('Base Sepolia test network');
    expect(label.note).toContain('Testnet');
    expect(en.t('bannerPill')).toContain('Not INTACHAIN');
    expect(en.t('bannerPill')).toContain('not audited');
  });

  it('never states audited true or live mainnet in any English blocker sentence', () => {
    for (const action of PROTOCOL_ACTIONS)
      for (const found of blockersFor(action, healthy)) {
        const text = en.t(found.key, found.params);
        expect(text, found.code).not.toMatch(/audited:\s*true|mainnet (is )?live|INTACHAIN (is )?live/i);
      }
    expect(en.t('blk_p1_go')).toContain('launch is not approved');
    expect(en.t('blk_p1_go')).not.toMatch(/Nitro|P1 GO/);
    expect(en.t('blk_not_audited')).toContain('Not audited');
  });
});
