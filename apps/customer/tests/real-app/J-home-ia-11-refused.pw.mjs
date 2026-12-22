// World: restart, stack
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { founderTotp, makeContext } from '../../../../tooling/scripts/local-test-gates.mjs';
import { FOUNDER_VAULT_NAME } from '../../../../tooling/scripts/local-test-founders.mjs';
import { HOME_PARTNER_ASSET, HOME_TRANSFER_AMOUNT } from '../../../../tooling/scripts/local-test-home.mjs';
import { COMPOSE, run, seedService } from './tester-compose.mjs';
import { STATE, openBell, seedContent, seedForThisFile, vault } from './tester-content.mjs';
import { ROOT } from './stack.mjs';

// J-home-ia-11 #4, the refused starts, in the running app (docs/roadmap/journeys.json). Split from J-home-ia-11.pw.mjs so no
// one file holds the whole journey's time: this step took 2.5 of that file's 8 minutes (run 51054264422). The same step,
// unchanged, after the same seed run.
const J = 'J-home-ia-11';

test.describe.configure({ mode: 'default' });

const seedRun = seedForThisFile(test);

test(`${J} #4 the same image started as staging or production: the seed service exits with an error and creates nothing`, async ({
  page,
  stepPicture,
}) => {
  // The refused starts (each a node run) and then the founder's sign-in and Home: as long as #3's own budget.
  test.setTimeout(240_000);
  expect(seedRun().status, seedRun().out).toBe(0);
  const secrets = path.join(ROOT, '.env.founder-secrets.local');
  const secretsAt = () => (existsSync(secrets) ? statSync(secrets).mtimeMs : null);
  const founderVault = path.join(STATE, FOUNDER_VAULT_NAME);
  const vaultText = () => (existsSync(founderVault) ? readFileSync(founderVault, 'utf8') : null);
  const secretsBefore = secretsAt();
  const vaultBefore = vaultText();
  expect(vaultBefore, `${founderVault} is the enrolled founder vault`).not.toBeNull();
  const contentBefore = seedContent();

  for (const appEnv of ['staging', 'production']) {
    // The founder seed refuses before reading or writing anything, with its own refusal exit, 1 (local-founder-seed.test.mjs).
    const founders = run('tooling/scripts/local-founder-seed.mjs', ['init'], { INTAFACED_LOCAL_FOUNDER: '1', APP_ENV: appEnv });
    expect(founders.status, founders.out).toBe(1);
    expect(founders.out).toContain(`refusing [seed.app_env_not_local]: APP_ENV is "${appEnv}"`);
    // The test-content seed refuses before any database or ledger call.
    const content = run('tooling/scripts/local-test-seed.mjs', ['apply', '--state', STATE], { LOCAL_TEST: '1', APP_ENV: appEnv });
    expect(content.status, content.out).toBe(2);
    expect(content.out).toContain(`refusing [seed.app_env_not_local]: APP_ENV is "${appEnv}"`);
    // So does its Home step, which the seed service runs after apply.
    const home = run('tooling/scripts/local-test-seed.mjs', ['home', '--state', STATE], { LOCAL_TEST: '1', APP_ENV: appEnv });
    expect(home.status, home.out).toBe(2);
    expect(home.out).toContain(`refusing [seed.app_env_not_local]: APP_ENV is "${appEnv}"`);
  }
  expect(secretsAt()).toBe(secretsBefore);
  expect(vaultText()).toBe(vaultBefore);
  expect(seedContent()).toBe(contentBefore);

  // The seed service itself refuses to start: its entrypoint, run with that APP_ENV, exits non-zero.
  const seed = seedService();
  expect(seed, `no compose file (${COMPOSE.join(', ')}) has a seed service`).not.toBeNull();
  const entry = /tooling\/scripts\/[\w.-]+\.mjs/.exec(seed.block)?.[0];
  expect(entry, 'the seed service names no script').toBeTruthy();
  for (const appEnv of ['staging', 'production']) {
    const started = run(entry, [], { APP_ENV: appEnv });
    expect(started.status, started.out).toBe(2);
    expect(started.out).toContain(`refusing [seed.app_env_not_local]: APP_ENV is "${appEnv}"`);
  }
  // Its default steps start with the founder seed's init, so the founder files are re-read too.
  expect(secretsAt()).toBe(secretsBefore);
  expect(vaultText()).toBe(vaultBefore);
  expect(seedContent()).toBe(contentBefore);

  // In the app: the founder signs in with the same details as before the refused starts (the vault is unchanged) and Home
  // shows only what the test build's seed made in #3, one inbox row labelled TEST: the refused starts added nothing.
  const founder = vault().founders[0];
  const ctx = await makeContext({ log: () => {} });
  await page.goto('/login?redirect=%2Fhome');
  await page.fill('input[name=identifier]', founder.handle ?? founder.email);
  await page.fill('input[name=password]', founder.password);
  await page.fill('input[name=totp]', await founderTotp(ctx, 'a', founder.totpSecret));
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).toHaveURL(/\/home$/);
  const inbox = await openBell(page);
  const row = inbox.getByTestId('nf-row').filter({ hasText: `${HOME_TRANSFER_AMOUNT} ${HOME_PARTNER_ASSET}` });
  await expect(row).toHaveCount(1);
  await expect(row.getByText('TEST', { exact: true })).toHaveCount(0);
  // Read again after the page: still exactly the one row the test build's seed filed.
  expect(seedContent()).toBe(contentBefore);
  await stepPicture();
});
