import assert from 'node:assert/strict';

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  DOCKER_EDGE_PORT,
  GuardError,
  LOCAL_TEST_FOUNDERS,
  assertLocalTestFounderTarget,
  isDockerFounderHandle,
  isOperatorHandle,
} from './local-test-founders.mjs';

const refuses = (fn, re) => assert.throws(fn, (err) => err instanceof GuardError && re.test(err.message));
const tmp = () => mkdtempSync(join(tmpdir(), 'local-test-founders-'));

function marker(edge = 14500) {
  return {
    kind: 'intafaced-local-test-stack',
    ports: { edge, postgres: 15460, identity: 14502 },
    database: { host: '127.0.0.1', port: 15460, name: 'intafaced_local_test' },
  };
}

test('the labelled pair is not the operators and not the Docker founders', () => {
  assert.deepEqual(
    LOCAL_TEST_FOUNDERS.map((f) => f.handle),
    ['local_test_founder_a', 'local_test_founder_b'],
  );
  assert.deepEqual(
    LOCAL_TEST_FOUNDERS.map((f) => f.idVar),
    ['IDENTITY_FOUNDER_NITRO_USER_ID', 'IDENTITY_FOUNDER_PHANTOM_USER_ID'],
  );
  for (const f of LOCAL_TEST_FOUNDERS) {
    assert.equal(isOperatorHandle(f.handle), false);
    assert.equal(isDockerFounderHandle(f.handle), false);
  }
  assert.equal(isOperatorHandle('local_test_operator_a'), true);
  assert.equal(isDockerFounderHandle('local_nitro'), true);
  assert.equal(isDockerFounderHandle('local_phantom'), true);
});

test('guard: refuses without the local test stack marker, and refuses the Docker edge', () => {
  const stateDir = tmp();
  try {
    refuses(() => assertLocalTestFounderTarget({ marker: null, stateDir, edgeUrl: 'http://127.0.0.1:14500' }), /marker/);
    refuses(
      () => assertLocalTestFounderTarget({ marker: { kind: 'something-else' }, stateDir, edgeUrl: 'http://127.0.0.1:14500' }),
      /marker/,
    );
    refuses(() => assertLocalTestFounderTarget({ marker: marker(), stateDir: 'relative', edgeUrl: 'http://127.0.0.1:14500' }), /absolute/);
    refuses(
      () => assertLocalTestFounderTarget({ marker: marker(Number(DOCKER_EDGE_PORT)), stateDir, edgeUrl: 'http://127.0.0.1:4000' }),
      /4000/,
    );
    refuses(
      () =>
        assertLocalTestFounderTarget({
          marker: { ...marker(), database: { host: '127.0.0.1', port: 5432 } },
          stateDir,
          edgeUrl: 'http://127.0.0.1:14500',
        }),
      /5432/,
    );
    refuses(
      () =>
        assertLocalTestFounderTarget({
          marker: { ...marker(), database: { host: '10.0.0.5', port: 15460 } },
          stateDir,
          edgeUrl: 'http://127.0.0.1:14500',
        }),
      /127\.0\.0\.1/,
    );
    for (const edgeUrl of ['https://127.0.0.1:14500', 'http://localhost:14500', 'http://127.0.0.1:14501', 'http://127.0.0.1:14500/api']) {
      refuses(() => assertLocalTestFounderTarget({ marker: marker(), stateDir, edgeUrl }), /edge must be/);
    }
    const ok = assertLocalTestFounderTarget({ marker: marker(), stateDir, edgeUrl: 'http://127.0.0.1:14500' });
    assert.equal(ok.vaultPath, join(stateDir, 'founders.json'));
    assert.equal(ok.edgeUrl, 'http://127.0.0.1:14500');
    const composeOk = assertLocalTestFounderTarget({
      marker: { ...marker(Number(DOCKER_EDGE_PORT)), runtime: 'compose' },
      stateDir,
      edgeUrl: 'http://127.0.0.1:4000',
    });
    assert.equal(composeOk.edgeUrl, 'http://127.0.0.1:4000');
    refuses(
      () =>
        assertLocalTestFounderTarget({
          marker: { ...marker(Number(DOCKER_EDGE_PORT)), runtime: 'compose' },
          stateDir,
          edgeUrl: 'http://127.0.0.1:4001',
        }),
      /edge must be/,
    );
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});
