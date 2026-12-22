import { describe, expect, it } from 'vitest';
import { blockersFor, plainReason, type ProtocolSnapshot } from './blockers';
import { protocolCopy } from './copy';

const t = protocolCopy.forLocale('en').t;

describe('Protocol rooms speak plainly', () => {
  it('names a source that did not answer by what it is, never by a procedure', () => {
    const down = { status: 'down' as const, reason: 'unreachable', message: 'The service could not be reached.' };
    const snapshot = { chain: down, audit: down, indexer: down, dex: down, health: down } as ProtocolSnapshot;
    const sources = new Set<string>();
    for (const action of ['swap', 'addLiquidity', 'smartAccount', 'stake'] as const)
      for (const found of blockersFor(action, snapshot)) if (found.code === 'source_no_reply') sources.add(found.params.source!);
    expect([...sources].sort()).toEqual(['DEX status', 'network status', 'service health', 'indexer status'].sort());
  });

  it('never doubles punctuation or prints an HTTP code when a reason is dropped into a sentence', () => {
    expect(plainReason('The service refused this request (502).')).toBe('The service refused this request');
    expect(plainReason('Node is down...')).toBe('Node is down');
    const down = { status: 'down' as const, reason: 'error', message: 'The service refused this request (502).' };
    const snapshot = { chain: down, audit: down, indexer: down, dex: down, health: down } as ProtocolSnapshot;
    const found = blockersFor('swap', snapshot)[0]!;
    const sentence = t(found.key, found.params);
    expect(sentence).toBe('Cannot confirm: network status did not answer (the service refused this request).');
    expect(sentence).not.toMatch(/502|\.\)\./);
  });

  it('says the service is not connected here only for the gateway\'s own "not connected" answer', () => {
    const unwired = { status: 'down' as const, reason: 'unreachable', message: 'x', code: 'edge.upstream_unwired' };
    const snapshot = { chain: unwired, audit: unwired, indexer: unwired, dex: unwired, health: unwired } as ProtocolSnapshot;
    const found = blockersFor('swap', snapshot)[0]!;
    expect(t(found.key, found.params)).toBe('The Protocol service is not connected here.');
    const dexSnapshot = {
      ...snapshot,
      chain: { status: 'ok', data: { reachable: true, configuredChainId: 84532, observedChainId: 84532 } },
    };
    const dexFound = blockersFor('addLiquidity', dexSnapshot as ProtocolSnapshot).find((entry) => entry.code === 'source_not_connected')!;
    expect(dexFound.params.service).toBe('DEX');
    const crashed = {
      status: 'down' as const,
      reason: 'unreachable',
      message: 'The service could not be reached.',
      code: 'edge.upstream_unavailable',
    };
    const crashedSnapshot = { ...snapshot, chain: crashed } as ProtocolSnapshot;
    expect(blockersFor('swap', crashedSnapshot)[0]!.code).toBe('source_no_reply');
  });
});
