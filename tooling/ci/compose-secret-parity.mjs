#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const ROOT = process.cwd();
const COMPOSE = 'docker-compose.apps.yml';

const SECRET_VAR =
  /(?:^|_)(?:SECRET|PASSWORD|TOKEN|CREDENTIAL|MNEMONIC|SEED|SEED_PHRASE|KEY|PRIVATE_KEY|API_KEY|ACCESS_KEY)S?(?:_(?:LIVE|TEST|PROD|PRODUCTION|STAGING|DEV|SANDBOX|V\d+|\d+))*$/;

const BUSINESS_KEY =
  /(?:^|_)(?:IDEMPOTENCY|BUSINESS|DEDUPE|CACHE|ROUTING|PARTITION|SORT|PRIMARY|FOREIGN|UNIQUE|INDEX|OBJECT|STORAGE|BUCKET|RECORD|MAP|LOOKUP|PUBLIC)_KEYS?$/;

const isSecretVar = (key) => SECRET_VAR.test(key) && !BUSINESS_KEY.test(key);

const ZOD_FIELD = /([A-Z][A-Z0-9_]*)\s*:\s*(z\.[^\n]*)/;

const isRequired = (chain) => !/\.optional\s*\(/.test(chain) && !/\.default\s*\(/.test(chain);

const joinChains = (source) => source.replace(/\n\s*\./g, '.');

function requiredSecretsIn(source) {
  const found = new Set();
  const re = new RegExp(ZOD_FIELD.source, 'g');
  let m;
  while ((m = re.exec(joinChains(source))) !== null) {
    const [, key, chain] = m;
    if (!isSecretVar(key)) continue;
    if (!isRequired(chain)) continue;
    found.add(key);
  }
  return found;
}

const configSrc = readFileSync(join(ROOT, 'packages/config/src/env.ts'), 'utf8');
const slices = new Map();
for (const m of configSrc.matchAll(/export const (\w+EnvSchema)\s*=\s*z\.object\(\{([\s\S]*?)\n\}\)/g)) {
  slices.set(m[1], requiredSecretsIn(m[2]));
}
const composed = /export const serviceEnvSchema\s*=([\s\S]*?);/.exec(configSrc);
if (composed) {
  const union = new Set();
  for (const s of composed[1].matchAll(/(\w+EnvSchema)/g)) for (const v of slices.get(s[1]) ?? []) union.add(v);
  slices.set('serviceEnvSchema', union);
}

const serviceEnvFiles = execFileSync('git', ['ls-files', 'services/*/src/env.ts'], {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
})
  .split('\n')
  .filter(Boolean);

const required = new Map();
for (const rel of serviceEnvFiles) {
  const name = rel.split('/')[1];
  const src = joinChains(readFileSync(join(ROOT, rel), 'utf8'));
  const need = new Set();

  for (const m of src.matchAll(/(\w+EnvSchema)/g)) for (const v of slices.get(m[1]) ?? []) need.add(v);

  const inlineRe = new RegExp(ZOD_FIELD.source, 'g');
  let m;
  while ((m = inlineRe.exec(src)) !== null) {
    const [, key, chain] = m;
    if (!isSecretVar(key)) continue;
    if (isRequired(chain)) need.add(key);
    else need.delete(key);
  }
  required.set(name, need);
}

const composePath = join(ROOT, COMPOSE);
if (!existsSync(composePath)) {
  console.error(`✖ compose-secret-parity — ${COMPOSE} not found`);
  process.exit(1);
}
const composeLines = readFileSync(composePath, 'utf8').split(/\r?\n/);

const anchorVars = new Map();
{
  let anchor = null;
  for (const line of composeLines) {
    const decl = /^x-[\w-]+:\s*&([\w-]+)\s*$/.exec(line);
    if (decl) {
      anchor = decl[1];
      anchorVars.set(anchor, new Set());
      continue;
    }
    if (/^\S/.test(line)) anchor = null;
    if (!anchor) continue;
    const kv = /^\s{2}([A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(line);
    if (kv) anchorVars.get(anchor).add(kv[1]);
  }
}

const supplied = new Map();
{
  let svc = null;
  let inEnv = false;
  for (const line of composeLines) {
    const svcDecl = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (svcDecl) {
      svc = svcDecl[1];
      inEnv = false;
      supplied.set(svc, new Set());
      continue;
    }
    if (!svc) continue;
    if (/^ {4}\S/.test(line)) inEnv = /^ {4}environment:/.test(line);
    if (!inEnv) continue;

    const merge = /^\s*<<:\s*(?:\[([^\]]+)\]|\*([\w-]+))/.exec(line);
    if (merge) {
      const names = merge[1] ? merge[1].split(',') : [merge[2]];
      for (const raw of names) for (const v of anchorVars.get(raw.trim().replace(/^\*/, '')) ?? []) supplied.get(svc).add(v);
      continue;
    }
    const kv = /^ {6}([A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(line);
    if (kv) supplied.get(svc).add(kv[1]);
  }
}

const FIXED_IN_OPEN_PR = [];
const excusedKey = (svc, missing) => `${svc}:${[...missing].sort().join(',')}`;
const EXCUSED = new Map(FIXED_IN_OPEN_PR.map((e) => [excusedKey(e.svc, e.missing), e]));

const gaps = [];
const excused = [];
const notDeployed = [];
const seenExcuses = new Set();
for (const [svc, need] of required) {
  if (!supplied.has(svc)) {
    if (need.size > 0) notDeployed.push({ svc, need: [...need].sort() });
    continue;
  }
  const missing = [...need].filter((v) => !supplied.get(svc).has(v)).sort();
  if (missing.length === 0) continue;
  const k = excusedKey(svc, missing);
  const excuse = EXCUSED.get(k);
  if (excuse) {
    seenExcuses.add(k);
    excused.push({ svc, missing, ref: excuse.ref });
  } else {
    gaps.push({ svc, missing });
  }
}

const staleExcuses = FIXED_IN_OPEN_PR.filter((e) => !seenExcuses.has(excusedKey(e.svc, e.missing)));

if (excused.length > 0) {
  console.log(`\n⚠ ${excused.length} parity gap(s) already fixed on another branch — reported, not failing\n`);
  for (const e of excused) console.log(`  ${e.svc} — ${e.missing.join(', ')} → ${e.ref}`);
  console.log('');
}

if (staleExcuses.length > 0) {
  console.error(`\n✖ COMPOSE SECRET PARITY FAILED — ${staleExcuses.length} stale FIXED_IN_OPEN_PR entr(ies)\n`);
  for (const e of staleExcuses) {
    console.error(`  ${e.svc} — ${e.missing.join(', ')} (${e.ref})`);
    console.error('      no such gap exists any more. If that PR merged, delete this entry.\n');
  }
  process.exit(1);
}

if (notDeployed.length > 0) {
  console.error(`\n✖ COMPOSE SECRET PARITY FAILED — ${notDeployed.length} service(s) require secrets and are in no ${COMPOSE} block\n`);
  for (const { svc, need } of notDeployed) {
    console.error(`  ${svc} — requires ${need.join(', ')} and has no compose service of that name`);
    console.error('      it is not misconfigured, it is not deployed: no container, no logs, no restart loop.\n');
  }
  console.error(`  Give it a block in ${COMPOSE}, or rename the mismatched one — a service list and a`);
  console.error('  fleet definition that disagree is exactly the silence #442 hid in.\n');
  process.exit(1);
}

if (gaps.length > 0) {
  console.error(`\n✖ COMPOSE SECRET PARITY FAILED — ${gaps.length} service(s) would crash-loop on their next container recreate\n`);
  for (const { svc, missing } of gaps) {
    console.error(`  ${svc} — declares but is never given: ${missing.join(', ')}`);
    for (const v of missing) {
      if (v === 'EDGE_PRINCIPAL_SECRET') console.error('      add `*edge-secret` to its `environment:` merge list');
      else if (v === 'INTERNAL_SERVICE_SECRET') console.error('      add `*internal-secret` to its `environment:` merge list');
      else console.error(`      add \`${v}: \${${v}:?missing — copy .env.example to .env}\` to its environment block`);
    }
    console.error('');
  }
  console.error('  A running container keeps the environment it started with, so this does NOT');
  console.error('  show up as a failure today — it shows up during the next deploy, or the next');
  console.error('  secret rotation, which is when nobody is looking for it. That is how #431');
  console.error(`  hid. Blast-radius map: docs/SECRET-ROTATION-READINESS.md\n`);
  process.exit(1);
}

const checked = [...required.values()].reduce((n, s) => n + s.size, 0);

if (required.size === 0 || supplied.size === 0 || checked === 0) {
  console.error('\n✖ COMPOSE SECRET PARITY FAILED — NOTHING WAS COMPARED.');
  console.error(`  ${required.size} service env schema(s), ${checked} required secret binding(s), ${supplied.size} compose service(s).`);
  console.error('  A zero on any of those means a parse stopped matching, not that the fleet is clean.');
  console.error(`  Check requiredSecretsIn() against the per-service env.ts, and the environment: parse against ${COMPOSE}.\n`);
  process.exit(1);
}

console.log(`✓ compose-secret-parity — ${checked} required secret binding(s) across ${supplied.size} compose service(s) wired`);
