import assert from 'node:assert/strict';
import test from 'node:test';
import { onlyHere, onlyOurs } from './only.mjs';

const here = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' };
const repo = '/home/runner/work/app/app';

test('a machine that is thrown away, with the bank it started', () => {
  onlyHere(here);
  onlyOurs(here, { cwd: `${repo}/crates/svc-bank`, repo });
});
test("the beta's box, somebody's computer and a runner of our own are refused", () => {
  for (const env of [
    {},
    { GITHUB_ACTIONS: 'true' },
    { ...here, RUNNER_ENVIRONMENT: 'self-hosted' },
    { RUNNER_ENVIRONMENT: 'github-hosted' },
  ]) {
    assert.throws(() => onlyHere(env), /only on a GitHub test machine/);
    assert.throws(() => onlyOurs(env, { cwd: repo, repo }), /only on a GitHub test machine/);
  }
});
test('a bank from another checkout stays as it is', () => {
  for (const cwd of ['/srv/beta/crates/svc-bank', `${repo}-2/crates/svc-bank`, '/'])
    assert.throws(() => onlyOurs(here, { cwd, repo }), /somebody else/);
});
