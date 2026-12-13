import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadManifest, parseTlcOutput, renderTlcConfig } from './run-tlc.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');

// Catches: any of the 5 formal TLA+ models, Mermaid statecharts, or covered production source paths disappearing or drifting out of manifest.json.
test('formal manifest names all 5 TLA+ state machines, their Mermaid charts, and real source files', () => {
  const manifest = loadManifest();
  assert.equal(manifest.models.length, 5);
  for (const model of manifest.models) {
    const tlaPath = path.join(REPO_ROOT, model.file);
    const chartPath = path.join(HERE, model.chart);
    assert.ok(fs.existsSync(tlaPath), `missing TLA+ model: ${model.file}`);
    assert.ok(fs.existsSync(chartPath), `missing Mermaid statechart: ${model.chart}`);
    const tla = fs.readFileSync(tlaPath, 'utf8');
    assert.match(tla, new RegExp(`MODULE\\s+${model.module}`));
    for (const inv of model.invariants) {
      assert.ok(tla.includes(`${inv} ==`), `${model.module} missing invariant ${inv}`);
    }
    const chart = fs.readFileSync(chartPath, 'utf8');
    assert.match(chart, /^stateDiagram-v2/);
    for (const covered of model.covers) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, covered)), `${model.module} covers missing source file: ${covered}`);
    }
  }
});

// Catches: renderTlcConfig formatting TLA+ booleans as lowercase JS literals (true/false instead of TRUE/FALSE), which makes TLC abort with a parse error.
test('renderTlcConfig emits valid TLA+ constants and invariants', () => {
  const cfg = renderTlcConfig({
    constants: { MaxSeq: 2, DedupFillId: true, BrokenFlag: false },
    invariants: ['NoDuplicateFillEvents', 'NoLostFillEvents'],
  });
  assert.match(cfg, /SPECIFICATION Spec/);
  assert.match(cfg, /DedupFillId = TRUE/);
  assert.match(cfg, /BrokenFlag = FALSE/);
  assert.match(cfg, /NoDuplicateFillEvents/);
});

// Catches: parseTlcOutput failing to distinguish a clean TLC pass from an invariant counterexample or missing state counts.
test('parseTlcOutput parses clean runs and invariant violation counterexamples', () => {
  const pass = parseTlcOutput('Model checking completed. No error has been found.\n1,234 distinct states found.', 0);
  assert.equal(pass.noError, true);
  assert.equal(pass.distinctStates, 1234);
  assert.equal(pass.violatedInvariant, null);

  const fail = parseTlcOutput(
    'Error: Invariant NoDuplicateFillEvents is violated.\nState 1: <Initial predicate>\n42 distinct states found.',
    12,
  );
  assert.equal(fail.noError, false);
  assert.equal(fail.violatedInvariant, 'NoDuplicateFillEvents');
  assert.equal(fail.distinctStates, 42);
  assert.match(fail.counterexample ?? '', /State 1/);
});
