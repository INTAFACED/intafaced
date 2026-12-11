import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CRATES = join(ROOT, 'crates');
const COMPOSE = readFileSync(join(ROOT, 'docker-compose.apps.yml'), 'utf8');

const binaryCrates = readdirSync(CRATES, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== 'vendor' && existsSync(join(CRATES, d.name, 'src', 'main.rs')))
  .map((d) => d.name);

test('every Rust service binary has its own image, and the compose stack builds it', () => {
  const unserved = binaryCrates.filter(
    (name) => !existsSync(join(CRATES, name, 'Dockerfile')) || !COMPOSE.includes(`dockerfile: crates/${name}/Dockerfile`),
  );
  assert.deepEqual(
    unserved,
    [],
    `served by nothing: ${unserved.join(', ')}. Serve it (crates/<crate>/Dockerfile and a compose service) or delete the crate.`,
  );
});
