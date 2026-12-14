/**
 * C8 fail-first golden: compose empty-passes RPC and venue; omitted venue
 * remains a named refusal (`indexer.venue_unset`) rather than an empty book.
 * Owner may set the disposable Anvil fixture explicitly — this mill does not.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeServiceBlock } from '@intafaced/config/compose';

const COMPOSE = resolve(import.meta.dirname, '../../../docker-compose.apps.yml');

function indexerBlock(source: string): string {
  return composeServiceBlock(source, 'svc-indexer');
}

describe('socket.clob-contracts Anvil wire golden', () => {
  it('keeps the compose seam explicit and non-custodial', () => {
    const source = readFileSync(COMPOSE, 'utf8');
    const block = indexerBlock(source);
    expect(block).toContain('INDEXER_RPC_URL: ${INDEXER_RPC_URL:-}');
    expect(block).not.toMatch(/INDEXER_RPC_URL:.*evm:8545/);
    expect(block).toContain('INDEXER_VENUE_ADDRESS: ${INDEXER_VENUE_ADDRESS:-}');
    expect(block).not.toMatch(/INDEXER_VENUE_ADDRESS:.*0x0116/);
    expect(block).toContain('indexer.venue_unset');
    expect(block).not.toMatch(/PRIVATE_KEY|SIGNING_KEY|LEDGER_URL/);
  });
});
