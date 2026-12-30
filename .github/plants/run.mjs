// MACHINE of MACHINES: takes every so many-th task of tasks.json, makes its change in a copy, and tells its stories there.
import { spawn } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const { MACHINE, MACHINES, RUNNER_TEMP, GITHUB_WORKSPACE: root } = process.env;
const app = `${root}/apps/customer`,
  dir = 'src/features/protocol/embedded-wallet',
  script = `${root}/tooling/scripts/local-test-wallet-provider`,
  out = `${RUNNER_TEMP}/plants`;
mkdirSync(out, { recursive: true });
const tasks = JSON.parse(readFileSync(`${root}/.github/plants/tasks.json`, 'utf8')).filter(
  (_, i) => i % Number(MACHINES) === Number(MACHINE) - 1,
);
const run = async ({ id, edits = [], from: first, stories, env = {} }) => {
  const name = `${id}-${first}`.toLowerCase(),
    to = `${app}/${dir}-${name}`,
    server = `${script}-${name}.mjs`;
  cpSync(`${app}/${dir}`, to, { recursive: true });
  cpSync(`${script}.mjs`, server);
  const change = (path, from, by) => {
    const text = readFileSync(path, 'utf8');
    if (!text.includes(from)) throw new Error(`${id}: not there: ${from.slice(0, 90)}`);
    writeFileSync(
      path,
      text.replace(from, () => by),
    );
  };
  let said = '';
  const began = Date.now();
  let code = 1;
  try {
    if (readFileSync(`${to}/owner-stories.testkit.ts`, 'utf8').includes('local-test-wallet-provider.mjs'))
      change(`${to}/owner-stories.testkit.ts`, 'local-test-wallet-provider.mjs', `local-test-wallet-provider-${name}.mjs`);
    for (const [file, from, by] of edits) change(file === 'server' ? server : `${to}/${file}`, from, by);
    code = await new Promise((done) => {
      const p = spawn('node_modules/.bin/vitest', ['run', `${dir}-${name}/owner-stories.test.ts`], {
        cwd: app,
        env: { ...process.env, SEED: String(first), STORIES: String(stories), SHRINK: '0', VITEST_MAX_WORKERS: '1', NO_COLOR: '1', ...env },
      });
      p.stdout.on('data', (d) => (said += d));
      p.stderr.on('data', (d) => (said += d));
      p.on('close', done);
    });
  } catch (error) {
    said = `Error: ${error.message}`;
  }
  writeFileSync(`${out}/${name}.txt`, said);
  const why = [
    ...new Set(
      said
        .split('\n')
        .filter((l) => /^Error: |stories, first|^\s+!! |✗|× /.test(l))
        .map((l) => l.trim().slice(0, 260)),
    ),
  ];
  const line = JSON.stringify({ id, from: first, stories, red: code !== 0, s: Math.round((Date.now() - began) / 1000), why });
  console.log(line);
  appendFileSync(`${out}/sum.jsonl`, `${line}\n`);
};
await Promise.all(
  [0, 1, 2, 3].map(async () => {
    for (let one = tasks.shift(); one; one = tasks.shift()) await run(one);
  }),
);
