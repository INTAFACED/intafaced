/**
 * Lint checks on Hyperliquid's test-network funding and daily venue workflows (#12387):
 *   1. `.github/workflows/hl-faucet-activate.yml` enforces its cap from a durable committed record
 *      (`packages/venue-hyperliquid/scripts/faucet-activations.json`), not from GitHub Actions run history alone
 *      (runs expire or can be deleted, which would otherwise reset the cap on real mainnet USDC spend).
 *   2. No key secret used by `.github/workflows/hl-faucet-activate.yml` (which holds real mainnet USDC) is passed to
 *      the 90-minute browser suite in `.github/workflows/hl-venue-daily.yml`.
 *
 * Planted faults at the bottom prove each rule fails on the shape it forbids. Run by tooling/scripts/tooling-tests.mjs.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadYaml } from './workflow-writes.mjs';

const YAML = await loadYaml();
const ROOT = process.cwd();
const WORKFLOWS = join(ROOT, '.github', 'workflows');
const ACTIVATIONS_REL = 'packages/venue-hyperliquid/scripts/faucet-activations.json';
const ACTIVATIONS_PATH = join(ROOT, ACTIVATIONS_REL);
const FAUCET_SCRIPT_PATH = join(ROOT, 'packages/venue-hyperliquid/scripts/faucet-activate.ts');

/** Collect every non-GITHUB_TOKEN secret name referenced in a parsed YAML workflow via `secrets.<NAME>`. */
export function workflowSecrets(text, yaml = YAML) {
  const doc = yaml.parse(text);
  const found = new Set();
  const walk = (node) => {
    if (typeof node === 'string') {
      for (const m of node.matchAll(/\bsecrets\.([A-Z0-9_]+)\b/g)) {
        if (m[1] !== 'GITHUB_TOKEN') found.add(m[1]);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        walk(k);
        walk(v);
      }
    }
  };
  walk(doc);
  return found;
}

/**
 * Problems with `.github/workflows/hl-faucet-activate.yml` and `.github/workflows/hl-venue-daily.yml`, or [].
 * `activationsText` is the committed record file's text (or null when missing).
 */
export function hlFundingWorkflowFaults({ faucetWorkflow, dailyWorkflow, activationsText, faucetScript }, yaml = YAML) {
  const faults = [];
  const faucetSecrets = workflowSecrets(faucetWorkflow, yaml);
  const dailySecrets = workflowSecrets(dailyWorkflow, yaml);

  if (faucetSecrets.size === 0) {
    faults.push('hl-faucet-activate.yml references no key secret (check parser or workflow)');
  }
  for (const s of faucetSecrets) {
    if (dailySecrets.has(s)) {
      faults.push(
        `hl-venue-daily.yml shares secret ${s} with hl-faucet-activate.yml: the key that can spend real mainnet funds must not be given to the browser suite`,
      );
    }
  }
  if (dailySecrets.has('HL_TESTNET_TRADER_KEY')) {
    faults.push('hl-venue-daily.yml references secrets.HL_TESTNET_TRADER_KEY; use a dedicated testnet-only secret instead');
  }

  // Durable cap: workflow and script must read the committed activation record rather than run history alone.
  if (!faucetWorkflow.includes(ACTIVATIONS_REL)) {
    faults.push(
      `hl-faucet-activate.yml does not read the durable committed counter ${ACTIVATIONS_REL} (counting workflow runs alone resets on run expiry or deletion)`,
    );
  }
  if (!faucetScript.includes('faucet-activations.json')) {
    faults.push('packages/venue-hyperliquid/scripts/faucet-activate.ts does not enforce the committed faucet-activations.json record');
  }
  if (activationsText === null) {
    faults.push(`${ACTIVATIONS_REL} is missing: the activation cap must be backed by a committed record`);
  } else {
    let parsed;
    try {
      parsed = JSON.parse(activationsText);
    } catch (err) {
      faults.push(`${ACTIVATIONS_REL} is not valid JSON: ${err.message}`);
    }
    if (parsed) {
      if (!Array.isArray(parsed.activations)) {
        faults.push(`${ACTIVATIONS_REL} must contain an activations array`);
      } else {
        const ids = new Set();
        for (const entry of parsed.activations) {
          if (!Number.isInteger(entry?.runId) || entry.runId <= 0) {
            faults.push(`${ACTIVATIONS_REL} has an activation entry without a positive integer runId`);
          } else {
            ids.add(entry.runId);
          }
        }
        if (ids.size < 2) {
          faults.push(`${ACTIVATIONS_REL} records only ${ids.size} unique run(s), fewer than the 2 runs already spent on 27 Nov 2026`);
        }
      }
    }
  }

  return faults;
}

test('hl-faucet-activate has a durable committed cap and hl-venue-daily never receives the mainnet-capable key secret', () => {
  const faucetWorkflow = readFileSync(join(WORKFLOWS, 'hl-faucet-activate.yml'), 'utf8');
  const dailyWorkflow = readFileSync(join(WORKFLOWS, 'hl-venue-daily.yml'), 'utf8');
  const faucetScript = readFileSync(FAUCET_SCRIPT_PATH, 'utf8');
  const activationsText = existsSync(ACTIVATIONS_PATH) ? readFileSync(ACTIVATIONS_PATH, 'utf8') : null;
  const faults = hlFundingWorkflowFaults({ faucetWorkflow, dailyWorkflow, activationsText, faucetScript });
  assert.deepEqual(faults, [], `\n${faults.join('\n')}`);
});

test('planted: sharing the mainnet-capable secret with hl-venue-daily fails', () => {
  const faucetWorkflow = readFileSync(join(WORKFLOWS, 'hl-faucet-activate.yml'), 'utf8');
  const dailyWorkflow = readFileSync(join(WORKFLOWS, 'hl-venue-daily.yml'), 'utf8').replaceAll(
    'secrets.HL_TESTNET_DAILY_KEY',
    'secrets.HL_TESTNET_TRADER_KEY',
  );
  const faucetScript = readFileSync(FAUCET_SCRIPT_PATH, 'utf8');
  const activationsText = existsSync(ACTIVATIONS_PATH) ? readFileSync(ACTIVATIONS_PATH, 'utf8') : null;
  const faults = hlFundingWorkflowFaults({ faucetWorkflow, dailyWorkflow, activationsText, faucetScript });
  assert.ok(
    faults.some((f) => /shares secret HL_TESTNET_TRADER_KEY/.test(f)),
    `expected shared-secret fault, got: ${faults.join('; ')}`,
  );
});

test('planted: counting only workflow run history or emptying the committed record fails', () => {
  const faucetWorkflow = readFileSync(join(WORKFLOWS, 'hl-faucet-activate.yml'), 'utf8');
  const dailyWorkflow = readFileSync(join(WORKFLOWS, 'hl-venue-daily.yml'), 'utf8');
  const faucetScript = readFileSync(FAUCET_SCRIPT_PATH, 'utf8');
  const activationsText = existsSync(ACTIVATIONS_PATH) ? readFileSync(ACTIVATIONS_PATH, 'utf8') : null;

  const noFileRef = faucetWorkflow.replaceAll(ACTIVATIONS_REL, 'removed');
  const faultsNoRef = hlFundingWorkflowFaults({
    faucetWorkflow: noFileRef,
    dailyWorkflow,
    activationsText,
    faucetScript,
  });
  assert.ok(
    faultsNoRef.some((f) => /does not read the durable committed counter/.test(f)),
    `expected durable-counter fault, got: ${faultsNoRef.join('; ')}`,
  );

  const emptyRecord = JSON.stringify({ maxRunsEver: 2, activations: [] });
  const faultsEmpty = hlFundingWorkflowFaults({
    faucetWorkflow,
    dailyWorkflow,
    activationsText: emptyRecord,
    faucetScript,
  });
  assert.ok(
    faultsEmpty.some((f) => /fewer than the 2 runs already spent/.test(f)),
    `expected spent-runs fault, got: ${faultsEmpty.join('; ')}`,
  );
});
