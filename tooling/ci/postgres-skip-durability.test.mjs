// Every CI job that starts a Postgres service runs it without crash durability (tooling/ci/postgres-skip-durability.sh):
// with durability on, svc-pay's per-test TRUNCATE resets waited on a slow Tests runner's disk past their 30 s hook budget
// and turned an unrelated PR red (#10680, run 45328806557), while only the Rust job had turned it off (#9361). The
// workflows are read as text. Run by tooling/scripts/tooling-tests.mjs.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const SCRIPT = 'tooling/ci/postgres-skip-durability.sh';
const INFRA = 'uses: ./.github/actions/test-infra';

/** Each job of a workflow, by id, as its text: from `  <id>:` under `jobs:` to the next job. */
export function jobsOf(workflow) {
  const at = workflow.search(/^jobs:\n/m);
  if (at === -1) return {};
  const body = workflow.slice(at + 'jobs:\n'.length);
  const jobs = {};
  for (const part of body.split(/^(?= {2}[A-Za-z_][\w-]*:\n)/m)) {
    const id = /^ {2}([A-Za-z_][\w-]*):\n/.exec(part)?.[1];
    if (id) jobs[id] = part;
  }
  return jobs;
}

/** The jobs that start a Postgres service and never turn its crash durability off. */
export function durableJobs(workflow) {
  return Object.entries(jobsOf(workflow))
    .filter(([, text]) => /^ {4}services:\n(?: {6,}.*\n|\n)*? {6}postgres:\n/m.test(text))
    .filter(([, text]) => !text.includes(SCRIPT) && !text.includes(INFRA))
    .map(([id]) => id);
}

test('every workflow job with a Postgres service skips crash durability, itself or through test-infra', () => {
  const files = readdirSync(new URL('.github/workflows/', root)).filter((f) => /\.ya?ml$/.test(f));
  let services = 0;
  for (const file of files) {
    const workflow = read(`.github/workflows/${file}`);
    services += (workflow.match(/^ {6}postgres:\n/gm) ?? []).length;
    assert.deepEqual(durableJobs(workflow), [], `${file}: these jobs start Postgres with crash durability on`);
  }
  // Not zero over nothing: ci.yml's Tests, Rust and bug-test jobs, the bisect and CX-8 each start one.
  assert.ok(services >= 5, `found only ${services} Postgres services`);
});

test('test-infra turns durability off before any schema is made', () => {
  const infra = read('.github/actions/test-infra/action.yml');
  const off = infra.indexOf(`run: bash ${SCRIPT} `);
  assert.notEqual(off, -1, 'test-infra does not run the script');
  assert.ok(off < infra.indexOf('Bootstrap service schemas and roles'), 'test-infra turns durability off after the bootstrap');
});

test('the script turns all three settings off and fails when the server did not take them', () => {
  const script = read(SCRIPT);
  for (const name of ['fsync', 'synchronous_commit', 'full_page_writes']) {
    assert.match(script, new RegExp(`ALTER SYSTEM SET ${name} = off`));
  }
  assert.match(script, /pg_reload_conf\(\)/);
  assert.match(script, /\[ "\$got" = 'fsync=off full_page_writes=off synchronous_commit=off' \]/);
  assert.match(script, /exit 1\n$/);
});

test('a job that starts Postgres without either is named; one with either, or with no Postgres, is not', () => {
  const job = (id, extra) =>
    `  ${id}:\n    runs-on: ubuntu-24.04\n    services:\n      redis:\n        image: redis\n      postgres:\n        image: postgres:16-alpine\n    steps:\n${extra}`;
  const workflow = [
    'on: push\njobs:',
    job('plain', '      - run: pnpm test\n'),
    job('infra', `      - ${INFRA}\n`),
    job('direct', `      - run: bash ${SCRIPT} "$URL"\n`),
    '  nodb:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo postgres:\n',
  ].join('\n');
  assert.deepEqual(durableJobs(workflow), ['plain']);
});
