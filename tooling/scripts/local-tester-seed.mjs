#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));

const STEPS = Object.freeze({
  'local-tester-founders.mjs enrol': { script: 'local-tester-founders.mjs', args: ['enrol'], flag: 'LOCAL_TEST', state: true },
  'local-test-gates.mjs verify': { script: 'local-test-gates.mjs', args: ['verify'], flag: 'LOCAL_TEST', stateEnv: true },
  'local-test-gates.mjs terms': { script: 'local-test-gates.mjs', args: ['terms'], flag: 'LOCAL_TEST', stateEnv: true },
  'local-test-seed.mjs apply': { script: 'local-test-seed.mjs', args: ['apply'], flag: 'LOCAL_TEST', state: true },
  'local-test-seed.mjs home': { script: 'local-test-seed.mjs', args: ['home'], flag: 'LOCAL_TEST', state: true, notice: true },
  'local-test-seed.mjs status': { script: 'local-test-seed.mjs', args: ['status'], flag: 'LOCAL_TEST', state: true },
});
const DEFAULT_STEPS = Object.freeze(Object.keys(STEPS));

class GuardError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GuardError';
  }
}

function assertTesterBuild(env) {
  if (env.NODE_ENV === 'production')
    throw new GuardError('refusing: NODE_ENV is "production". The tester seed runs on dev or test builds only.');
  if (env.APP_ENV !== 'dev' && env.APP_ENV !== 'test') {
    const shown = env.APP_ENV === undefined || env.APP_ENV === '' ? 'not set' : `"${env.APP_ENV}"`;
    throw new GuardError(
      `refusing [seed.app_env_not_local]: APP_ENV is ${shown}; the tester seed runs only when it is exactly "dev" or "test", and seeded nothing.`,
    );
  }
}

function takeOption(args, flag, what) {
  const at = args.indexOf(flag);
  if (at === -1) return null;
  const value = args[at + 1];
  if (!value || value.startsWith('--')) throw new GuardError(`refusing: ${flag} needs ${what}`);
  args.splice(at, 2);
  return value;
}

function parseArgs(argv) {
  const args = [...argv];
  const state = takeOption(args, '--state', 'a directory');
  const noticeMinutes = takeOption(args, '--notice-minutes', 'a number of minutes');
  for (const step of args) if (!Object.hasOwn(STEPS, step)) throw new GuardError(`refusing: unknown seed step "${step}"`);
  const steps = args.length > 0 ? args : [...DEFAULT_STEPS];
  if (noticeMinutes !== null && !steps.some((name) => STEPS[name].notice))
    throw new GuardError('refusing: --notice-minutes is for the home step, which this run does not include');
  return { steps, state, noticeMinutes };
}

export function main(argv, env = process.env, { spawn = spawnSync, log = (line) => process.stderr.write(`${line}\n`) } = {}) {
  let plan;
  try {
    assertTesterBuild(env);
    plan = parseArgs(argv);
  } catch (err) {
    log(err.message);
    return err instanceof GuardError ? 2 : 1;
  }
  for (const name of plan.steps) {
    const step = STEPS[name];
    const args = [
      ...step.args,
      ...(step.notice && plan.noticeMinutes ? ['--notice-minutes', plan.noticeMinutes] : []),
      ...(step.state && plan.state ? ['--state', plan.state] : []),
    ];
    log(`seed: ${name}`);
    const began = Date.now();
    const res = spawn(process.execPath, [path.join(SCRIPTS, step.script), ...args], {
      env: { ...env, [step.flag]: '1', ...(step.stateEnv && plan.state ? { LOCAL_STACK_STATE: plan.state } : {}) },
      stdio: 'inherit',
    });
    log('PROFILE seed ' + plan.steps.indexOf(name) + ' ' + (Date.now() - began));
    const code = res.status ?? 1;
    if (code !== 0) {
      log(`seed: ${name} exited ${code}; the steps after it did not run`);
      return code;
    }
  }
  log(`seed: done (${plan.steps.length} steps)`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
