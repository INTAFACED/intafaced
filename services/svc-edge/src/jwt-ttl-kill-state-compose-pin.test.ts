import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeServiceBlock } from '@intafaced/config/compose';

const COMPOSE = resolve(import.meta.dirname, '../../../docker-compose.apps.yml');

function edgeServiceBlock(source: string): string {
  return composeServiceBlock(source, 'svc-edge');
}


describe('compose access-token TTL and kill-state path for svc-edge', () => {
  const compose = readFileSync(COMPOSE, 'utf8');
  const block = edgeServiceBlock(compose);


  it('pins EDGE_TRUST_PROXY to vendor-shell and does not invent a geo header or screening lists', () => {
    expect(block).toMatch(/^\s+EDGE_TRUST_PROXY:\s*\$\{EDGE_TRUST_PROXY:-172\.30\.0\.10\}\s*$/m);
    expect(block).not.toMatch(/EDGE_GEO_COUNTRY_HEADER:/);
    const screening = block
      .split('\n')
      .filter((line) => /^\s*INTAFACED_SANCTIONS/.test(line))
      .map((line) => line.trim());
    expect(screening).toEqual([
      'INTAFACED_SANCTIONS_REGIONS: ${INTAFACED_SANCTIONS_REGIONS:-}',
      'INTAFACED_SANCTIONS_LIST_SOURCE: ${INTAFACED_SANCTIONS_LIST_SOURCE:-}',
    ]);
    expect(block).not.toMatch(/JURISDICTION_MATRIX/);
  });
});
