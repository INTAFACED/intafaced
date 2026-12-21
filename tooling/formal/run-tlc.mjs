#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { executableInGit } from '../scripts/git-mode.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const MANIFEST_PATH = path.join(HERE, 'manifest.json');

export function loadManifest(manifestPath = MANIFEST_PATH) {
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
}

export function checkFormalSync(repoRoot = REPO_ROOT, manifestPath = path.join(repoRoot, 'tooling', 'formal', 'manifest.json')) {
  const manifest = loadManifest(manifestPath);
  const formalDir = path.dirname(manifestPath);
  const errors = [];
  for (const model of manifest.models ?? []) {
    const tlaPath = path.join(repoRoot, model.file);
    const chartPath = path.join(formalDir, model.chart);
    const checkSh = path.join(path.dirname(tlaPath), 'check.sh');
    if (!fs.existsSync(tlaPath)) {
      errors.push(`${model.id}: missing TLA+ model ${model.file}`);
    } else {
      const tla = fs.readFileSync(tlaPath, 'utf8');
      if (!new RegExp(`MODULE\\s+${model.module}\\b`).test(tla)) {
        errors.push(`${model.id}: ${model.file} does not declare MODULE ${model.module}`);
      }
      for (const inv of model.invariants ?? []) {
        if (!tla.includes(`${inv} ==`)) errors.push(`${model.id}: ${model.file} missing invariant ${inv}`);
      }
    }
    if (!fs.existsSync(checkSh)) {
      errors.push(`${model.id}: missing executable ${path.relative(repoRoot, checkSh)} for model-check.yml`);
    } else if (!executableInGit(repoRoot, path.relative(repoRoot, checkSh).split(path.sep).join('/'))) {
      errors.push(`${model.id}: ${path.relative(repoRoot, checkSh)} is not executable`);
    }
    if (!fs.existsSync(chartPath)) {
      errors.push(`${model.id}: missing Mermaid chart ${model.chart}`);
    } else if (!/^stateDiagram-v2/m.test(fs.readFileSync(chartPath, 'utf8'))) {
      errors.push(`${model.id}: ${model.chart} does not start with stateDiagram-v2`);
    }
    for (const covered of model.covers ?? []) {
      if (!fs.existsSync(path.join(repoRoot, covered))) {
        errors.push(`${model.id}: covers missing source file ${covered}`);
      }
    }
  }
  return { ok: errors.length === 0, errors, modelCount: (manifest.models ?? []).length };
}

export function coveredModelsFor(changedFiles, manifestPath = MANIFEST_PATH) {
  const manifest = loadManifest(manifestPath);
  const changed = new Set(changedFiles);
  return (manifest.models ?? []).filter((m) => (m.covers ?? []).some((c) => changed.has(c)));
}

export function renderTlcConfig({ constants, invariants }) {
  const lines = ['SPECIFICATION Spec'];
  const entries = Object.entries(constants ?? {});
  if (entries.length) {
    lines.push('CONSTANTS');
    for (const [k, v] of entries) {
      const lit = typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v);
      lines.push(`  ${k} = ${lit}`);
    }
  }
  lines.push('INVARIANTS');
  for (const inv of invariants) lines.push(`  ${inv}`);
  lines.push('CHECK_DEADLOCK FALSE');
  return `${lines.join('\n')}\n`;
}

export function parseTlcOutput(output, exitCode) {
  const distinctMatch = /([0-9,]+)\s+distinct states found/.exec(output);
  const distinctStates = distinctMatch ? Number(distinctMatch[1].replaceAll(',', '')) : null;
  const violatedMatch = /Invariant\s+([A-Za-z0-9_]+)\s+is violated/.exec(output);
  const violatedInvariant = violatedMatch ? violatedMatch[1] : null;
  const noError = exitCode === 0 && output.includes('No error has been found');
  const traceIdx = output.indexOf('is violated');
  const counterexample = traceIdx >= 0 ? output.slice(traceIdx).split('\n').slice(0, 35).join('\n').trim() : null;
  return { noError, distinctStates, violatedInvariant, counterexample, exitCode };
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function ensureTlaJar(manifest) {
  const cacheBase = process.env.TLA_CACHE || path.join(os.homedir(), '.cache', 'intafaced-tla');
  const jarDir = path.join(cacheBase, manifest.tlaVersion);
  const jarPath = path.join(jarDir, 'tla2tools.jar');
  if (fs.existsSync(jarPath) && sha256File(jarPath) === manifest.tlaSha256) {
    return jarPath;
  }
  fs.mkdirSync(jarDir, { recursive: true });
  const part = `${jarPath}.part`;
  const url = `https://github.com/tlaplus/tlaplus/releases/download/${manifest.tlaVersion}/tla2tools.jar`;
  const dl = spawnSync('curl', ['-fsSL', '-o', part, url], { encoding: 'utf8' });
  if (dl.status !== 0) {
    throw new Error(`Failed to download tla2tools.jar ${manifest.tlaVersion}: ${dl.stderr.trim()}`);
  }
  const got = sha256File(part);
  if (got !== manifest.tlaSha256) {
    fs.rmSync(part, { force: true });
    throw new Error(`tla2tools.jar SHA-256 mismatch: got ${got}, expected ${manifest.tlaSha256}`);
  }
  fs.renameSync(part, jarPath);
  return jarPath;
}

function detectJavaRunner() {
  const javaBin = process.env.JAVA || 'java';
  const native = spawnSync(javaBin, ['-version'], { encoding: 'utf8' });
  if (native.status === 0) return { mode: 'java', bin: javaBin };
  const docker = spawnSync('docker', ['image', 'inspect', 'eclipse-temurin:17-jre'], { encoding: 'utf8' });
  if (docker.status === 0) return { mode: 'docker', image: 'eclipse-temurin:17-jre' };
  const dockerGeneric = spawnSync('docker', ['--version'], { encoding: 'utf8' });
  if (dockerGeneric.status === 0) return { mode: 'docker', image: 'eclipse-temurin:17-jre' };
  return null;
}

function runTlcOnce({ runner, jarPath, tlaSourcePath, moduleName, cfgContent }) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `tlc-${moduleName}-`));
  try {
    fs.copyFileSync(tlaSourcePath, path.join(workDir, `${moduleName}.tla`));
    fs.writeFileSync(path.join(workDir, `${moduleName}.cfg`), cfgContent, 'utf8');
    let res;
    if (runner.mode === 'java') {
      res = spawnSync(
        runner.bin,
        [
          '-XX:+UseSerialGC',
          '-Xmx512m',
          '-cp',
          jarPath,
          'tlc2.TLC',
          '-workers',
          '1',
          '-cleanup',
          '-config',
          `${moduleName}.cfg`,
          `${moduleName}.tla`,
        ],
        { cwd: workDir, encoding: 'utf8', maxBuffer: 1 << 24 },
      );
    } else {
      const jarDir = path.dirname(jarPath);
      const jarName = path.basename(jarPath);
      res = spawnSync(
        'docker',
        [
          'run',
          '--rm',
          '-v',
          `${workDir}:/work`,
          '-v',
          `${jarDir}:/tla:ro`,
          '-w',
          '/work',
          runner.image,
          'java',
          '-XX:+UseSerialGC',
          '-Xmx512m',
          '-cp',
          `/tla/${jarName}`,
          'tlc2.TLC',
          '-workers',
          '1',
          '-cleanup',
          '-config',
          `${moduleName}.cfg`,
          `${moduleName}.tla`,
        ],
        { encoding: 'utf8', maxBuffer: 1 << 24 },
      );
    }
    const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
    return { ...parseTlcOutput(output, res.status ?? 1), output };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--check-sync')) {
    const sync = checkFormalSync(REPO_ROOT);
    if (!sync.ok) {
      process.stderr.write(`formal:check --check-sync FAILED (${sync.errors.length} drift(s)):\n`);
      for (const e of sync.errors) process.stderr.write(`  - ${e}\n`);
      process.exit(1);
    }
    process.stdout.write(
      `formal:check --check-sync PASS: ${sync.modelCount} TLA+ models, check.sh scripts, charts, and covered files in sync.\n`,
    );
    process.exit(0);
  }
  const onlyArgIdx = argv.indexOf('--only');
  const onlyId = onlyArgIdx >= 0 ? argv[onlyArgIdx + 1] : null;
  const jsonMode = argv.includes('--json');

  const manifest = loadManifest();
  const runner = detectJavaRunner();
  if (!runner) {
    process.stderr.write(
      'COULD NOT CHECK: neither java (JDK 11+) nor docker (eclipse-temurin:17-jre) is available.\n' +
        'Install OpenJDK 17 or pull eclipse-temurin:17-jre and rerun `pnpm formal:check`.\n',
    );
    process.exit(3);
  }
  const jarPath = ensureTlaJar(manifest);
  const models = onlyId ? manifest.models.filter((m) => m.id === onlyId || m.module === onlyId) : manifest.models;
  if (models.length === 0) {
    throw new Error(`No model matched --only ${onlyId}`);
  }

  const results = [];
  let failed = false;
  for (const model of models) {
    const tlaPath = path.join(REPO_ROOT, model.file);
    const cleanStart = Date.now();
    const clean = runTlcOnce({
      runner,
      jarPath,
      tlaSourcePath: tlaPath,
      moduleName: model.module,
      cfgContent: renderTlcConfig({ constants: model.cleanConstants, invariants: model.invariants }),
    });
    const cleanMs = Date.now() - cleanStart;

    const variants = [model.brokenVariant, ...(model.extraBrokenVariants ?? [])];
    const brokenRuns = [];
    for (const v of variants) {
      const brokenStart = Date.now();
      const broken = runTlcOnce({
        runner,
        jarPath,
        tlaSourcePath: tlaPath,
        moduleName: model.module,
        cfgContent: renderTlcConfig({ constants: v.constants, invariants: model.invariants }),
      });
      const brokenMs = Date.now() - brokenStart;
      const brokenOk = broken.violatedInvariant === v.expectedViolation;
      if (!brokenOk) failed = true;
      brokenRuns.push({
        name: v.name,
        ok: brokenOk,
        expected: v.expectedViolation,
        actual: broken.violatedInvariant,
        distinctStates: broken.distinctStates,
        ms: brokenMs,
        counterexample: broken.counterexample,
      });
    }

    const cleanOk = clean.noError;
    if (!cleanOk) failed = true;

    results.push({
      id: model.id,
      module: model.module,
      clean: { ok: cleanOk, distinctStates: clean.distinctStates, ms: cleanMs, violated: clean.violatedInvariant },
      broken: brokenRuns[0],
      extraBroken: brokenRuns.slice(1),
    });
  }

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ runner: runner.mode, tlaVersion: manifest.tlaVersion, results }, null, 2)}\n`);
  } else {
    process.stdout.write(`TLC ${manifest.tlaVersion} (${runner.mode}): checked ${results.length} state-machine models\n`);
    for (const r of results) {
      process.stdout.write(
        `  ${r.clean.ok ? 'PASS' : 'FAIL'} ${r.module} (clean): ${r.clean.distinctStates ?? '?'} distinct states in ${r.clean.ms}ms\n`,
      );
      for (const b of [r.broken, ...(r.extraBroken ?? [])]) {
        process.stdout.write(
          `  ${b.ok ? 'PASS' : 'FAIL'} ${r.module} (${b.name}): violated=${b.actual ?? 'none'} (expected ${b.expected}) in ${b.ms}ms\n`,
        );
      }
    }
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch((err) => {
    process.stderr.write(`formal:check error: ${err.message}\n`);
    process.exit(1);
  });
}
