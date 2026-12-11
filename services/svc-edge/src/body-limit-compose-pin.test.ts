import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { composeServiceBlock } from '@intafaced/config/compose';
import { loadEdgeEnv } from './testing/env-load-fixture.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function edgeServiceBlock(source: string): string {
  return composeServiceBlock(source, 'svc-edge');
}

const RATE_ENABLED = /^\s+EDGE_RATE_LIMIT_ENABLED:\s*\$\{EDGE_RATE_LIMIT_ENABLED:-true\}\s*$/gm;
const RATE_MAX = /^\s+EDGE_RATE_LIMIT_MAX:\s*\$\{EDGE_RATE_LIMIT_MAX:\?missing — copy \.env\.example to \.env\}\s*$/gm;
const RATE_WINDOW = /^\s+EDGE_RATE_LIMIT_WINDOW_MS:\s*\$\{EDGE_RATE_LIMIT_WINDOW_MS:\?missing — copy \.env\.example to \.env\}\s*$/gm;
const DEFAULT_REGION = /^\s+DEFAULT_REGION:\s*\$\{DEFAULT_REGION:-XX\}\s*$/gm;
const JWT_ACCESS = /^\s+JWT_ACCESS_SECRET:\s*\$\{JWT_ACCESS_SECRET:\?missing — copy \.env\.example to \.env\}\s*$/gm;
const JWT_ISSUER = /^\s+JWT_ISSUER:\s*\$\{JWT_ISSUER:-intafaced\}\s*$/gm;
const JWT_AUDIENCE = /^\s+JWT_AUDIENCE:\s*\$\{JWT_AUDIENCE:-intafaced\.api\}\s*$/gm;

describe('compose body-limit for svc-edge', () => {
  const compose = readFileSync(join(ROOT, 'docker-compose.apps.yml'), 'utf8');
  const block = edgeServiceBlock(compose);

  it('env.ts refuses blank body-limit — no 1048576 default', async () => {
    for (const blank of [undefined, '', '   ']) {
      await expect(loadEdgeEnv({ EDGE_BODY_LIMIT_BYTES: blank }), String(blank)).rejects.toThrow(/EDGE_BODY_LIMIT_BYTES/);
    }
    await expect(loadEdgeEnv({ EDGE_BODY_LIMIT_BYTES: '1023' })).rejects.toThrow(/EDGE_BODY_LIMIT_BYTES/);
    await expect(loadEdgeEnv({ EDGE_BODY_LIMIT_BYTES: '33554433' })).rejects.toThrow(/EDGE_BODY_LIMIT_BYTES/);
    expect((await loadEdgeEnv({ EDGE_BODY_LIMIT_BYTES: '1048576' })).EDGE_BODY_LIMIT_BYTES).toBe(1_048_576);
  });

  it('pins EDGE_TRUST_PROXY to vendor-shell and does not restamp EDGE_RATE_LIMIT / DEFAULT_REGION / JWT secrets', () => {
    expect(block).toMatch(/^\s+EDGE_TRUST_PROXY:\s*\$\{EDGE_TRUST_PROXY:-172\.30\.0\.10\}\s*$/m);
    expect(block.match(RATE_ENABLED)).toHaveLength(1);
    expect(block.match(RATE_MAX)).toHaveLength(1);
    expect(block.match(RATE_WINDOW)).toHaveLength(1);
    expect(block.match(DEFAULT_REGION)).toHaveLength(1);
    expect(block.match(JWT_ACCESS)).toHaveLength(1);
    expect(block.match(JWT_ISSUER)).toHaveLength(1);
    expect(block.match(JWT_AUDIENCE)).toHaveLength(1);
  });
});
