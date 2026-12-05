// garden/no-box-own-read on planted customer files: a door read naming an owner fires and names `ownRead`, in
// venue-api.ts's `read` and any `api.rest('/venue/…')`; `ownRead`, a read with no owner, a door record listed to stay on
// the box, a test file, and a `read` outside venue-api.ts do not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const RULE = 'garden(no-box-own-read)';
const VENUE_API = 'apps/customer/src/features/trade/venue-api.ts';

/** Each planted file's findings of this rule, as `file:line message`. */
function findings(files) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-box-own-read-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'unix', ...Object.keys(files)], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return out
      .split('\n')
      .filter((l) => l.includes(RULE))
      .map((l) => {
        const [file, line] = l.split(':');
        return { at: `${file}:${line}`, message: l };
      });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const api = `
declare const read: (path: string, schema: unknown, query: Record<string, string | undefined>, signal?: AbortSignal) => unknown;
declare const ownRead: (which: string, path: string, schema: unknown, query: Record<string, string | undefined>) => unknown;
declare const api: { rest: (path: string, schema: unknown, opts: unknown) => unknown };
declare const s: unknown;
export function venueApi(owner: string, nonce: string) {
  return {
    leverage: read('/leverage', s, { owner, symbol: 'ETH-PERP' }),
    fees: api.rest('/venue/fee-tier', s, { query: { owner } }),
    withdrawal: api.rest(\`/venue/withdrawals/\${encodeURIComponent(nonce)}\`, s, { query: { owner } }),
    own: ownRead('leverage', '/leverage', s, { owner }),
    markets: read('/markets', s, {}),
    kept: read('/orders', s, { owner }),
    other: api.rest('/trade/thing', s, { query: { owner } }),
  };
}
`;

test('a door read naming an owner fires, naming ownRead; ownRead, no owner, a kept record and a non-venue path do not', { skip }, () => {
  const found = findings({ [VENUE_API]: api });
  assert.deepEqual(
    found.map((f) => f.at),
    [`${VENUE_API}:8`, `${VENUE_API}:9`],
  );
  assert.match(found[0].message, /`\/leverage` names an owner through the door/);
  assert.match(found[0].message, /ownRead/);
  assert.match(found[1].message, /`\/fee-tier`/);
});

test('a `read` outside venue-api.ts and a test file are not judged', { skip }, () => {
  assert.deepEqual(
    findings({
      'apps/customer/src/features/other/reader.ts': api,
      'apps/customer/src/features/trade/venue-api.test.ts': api.replace("api.rest('/venue/fee-tier'", "api.rest('/venue/fee-x'"),
    }).map((f) => f.at),
    ['apps/customer/src/features/other/reader.ts:9'],
  );
});
