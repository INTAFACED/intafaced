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

const ENABLED = /^\s+EDGE_RATE_LIMIT_ENABLED:\s*\$\{EDGE_RATE_LIMIT_ENABLED:-true\}\s*$/gm;
const MAX = /^\s+EDGE_RATE_LIMIT_MAX:\s*\$\{EDGE_RATE_LIMIT_MAX:\?missing — copy \.env\.example to \.env\}\s*$/gm;
const WINDOW = /^\s+EDGE_RATE_LIMIT_WINDOW_MS:\s*\$\{EDGE_RATE_LIMIT_WINDOW_MS:\?missing — copy \.env\.example to \.env\}\s*$/gm;
const DEFAULT_REGION = /^\s+DEFAULT_REGION:\s*\$\{DEFAULT_REGION:-XX\}\s*$/gm;
const JWT_ACCESS = /^\s+JWT_ACCESS_SECRET:\s*\$\{JWT_ACCESS_SECRET:\?missing — copy \.env\.example to \.env\}\s*$/gm;
const JWT_ISSUER = /^\s+JWT_ISSUER:\s*\$\{JWT_ISSUER:-intafaced\}\s*$/gm;
const JWT_AUDIENCE = /^\s+JWT_AUDIENCE:\s*\$\{JWT_AUDIENCE:-intafaced\.api\}\s*$/gm;

describe('compose rate-limit flags for svc-edge', () => {
  const compose = readFileSync(join(ROOT, 'docker-compose.apps.yml'), 'utf8');
  const block = edgeServiceBlock(compose);

  it('env.ts still declares the flags this pin tracks; MAX/WINDOW have no git-default', async () => {
    expect((await loadEdgeEnv()).EDGE_RATE_LIMIT_ENABLED).toBe(true);
    expect((await loadEdgeEnv({ EDGE_RATE_LIMIT_ENABLED: 'false' })).EDGE_RATE_LIMIT_ENABLED).toBe(false);
    for (const key of ['EDGE_RATE_LIMIT_MAX', 'EDGE_RATE_LIMIT_WINDOW_MS']) {
      await expect(loadEdgeEnv({ [key]: undefined }), key).rejects.toThrow(new RegExp(key));
    }
    const published = await loadEdgeEnv({ EDGE_RATE_LIMIT_MAX: '300', EDGE_RATE_LIMIT_WINDOW_MS: '60000' });
    expect([published.EDGE_RATE_LIMIT_MAX, published.EDGE_RATE_LIMIT_WINDOW_MS]).toEqual([300, 60_000]);
  });

  it('compose svc-edge block passes unique keys once; MAX/WINDOW have no git-default', () => {
    expect(block).toMatch(/SERVICE_NAME:\s*svc-edge/);
    expect(block.match(ENABLED)).toHaveLength(1);
    expect(block.match(MAX)).toHaveLength(1);
    expect(block.match(WINDOW)).toHaveLength(1);
  });

  it('pins EDGE_TRUST_PROXY to vendor-shell and does not restamp DEFAULT_REGION / JWT secrets', () => {
    expect(block).toMatch(/^\s+EDGE_TRUST_PROXY:\s*\$\{EDGE_TRUST_PROXY:-172\.30\.0\.10\}\s*$/m);
    expect(block.match(DEFAULT_REGION)).toHaveLength(1);
    expect(block.match(JWT_ACCESS)).toHaveLength(1);
    expect(block.match(JWT_ISSUER)).toHaveLength(1);
    expect(block.match(JWT_AUDIENCE)).toHaveLength(1);
  });
});
