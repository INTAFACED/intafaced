#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');

const SCREENING_SRC = join(ROOT, 'packages', 'config', 'src', 'screening.ts');
const JURISDICTION_SRC = join(ROOT, 'packages', 'config', 'src', 'jurisdiction.ts');
const SANCTIONS_ENV = 'INTAFACED_SANCTIONS_REGIONS';

const failures = [];
let checks = 0;

function fail(msg) {
  failures.push(msg);
}

function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|mjs|js|yml|yaml|env|example|toml)$/i.test(entry.name) || entry.name.startsWith('.env')) {
      out.push(full);
    }
  }
  return out;
}

checks++;
if (!existsSync(SCREENING_SRC)) {
  console.error(
    'SCREENING CONTENT SCAN FAILED — packages/config/src/screening.ts is missing.\n' +
      'Cannot prove Class X list content is unshipped. This is not a clean bill of health.',
  );
  process.exit(1);
}

const screeningBody = readFileSync(SCREENING_SRC, 'utf8');
checks++;
if (!screeningBody.includes('UNSET_SCREENING_LIST')) {
  fail('screening.ts no longer exports UNSET_SCREENING_LIST — empty-ship contract lost');
}
checks++;
if (!/WHAT THIS FILE DELIBERATELY DOES NOT CONTAIN/i.test(screeningBody) && !/ships empty/i.test(screeningBody)) {
  fail('screening.ts lost the deliberate non-content / ships-empty contract in its header');
}
checks++;
if (/export const\s+\w*[Dd]efault\w*\s*=\s*\{[^}]*declaration:\s*'listed'/s.test(screeningBody)) {
  fail('screening.ts appears to export a default listed ScreeningList — invent list content refused');
}

const configSrc = join(ROOT, 'packages', 'config', 'src');
const configFiles = walkFiles(configSrc).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
checks++;
if (configFiles.length === 0) {
  console.error(
    'SCREENING CONTENT SCAN FAILED — packages/config/src has 0 non-test .ts files.\n' + 'NOTHING WAS SCANNED for invented list content.',
  );
  process.exit(1);
}

for (const file of configFiles) {
  if (file === SCREENING_SRC) continue;
  const body = readFileSync(file, 'utf8');
  if (/declaration:\s*'listed'/.test(body) && /regions:\s*\[/.test(body)) {
    fail(`${relative(ROOT, file)}: listed ScreeningList shape outside screening.ts — invent content refused`);
  }
}

const envRoots = [ROOT, join(ROOT, 'deploy'), join(ROOT, 'infra'), join(ROOT, 'tooling')];
const envFiles = [];
for (const root of envRoots) {
  if (!existsSync(root)) continue;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isFile() && (/\.env/i.test(entry.name) || /compose.*\.ya?ml$/i.test(entry.name) || /\.example$/i.test(entry.name))) {
      envFiles.push(full);
    }
    if (entry.isDirectory() && !['node_modules', 'dist', '.git', 'vendor'].includes(entry.name)) {
      try {
        for (const sub of readdirSync(full, { withFileTypes: true })) {
          if (!sub.isFile()) continue;
          const sfull = join(full, sub.name);
          if (/\.env/i.test(sub.name) || /compose.*\.ya?ml$/i.test(sub.name) || /\.example$/i.test(sub.name)) {
            envFiles.push(sfull);
          }
        }
      } catch {}
    }
  }
}

for (const name of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml', '.env.example', '.env.sample']) {
  const p = join(ROOT, name);
  if (existsSync(p) && statSync(p).isFile()) envFiles.push(p);
}

const uniqueEnv = [...new Set(envFiles)];
checks++;
for (const file of uniqueEnv) {
  let body;
  try {
    body = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  if (!body.includes(SANCTIONS_ENV)) continue;
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
    if (!trimmed.includes(SANCTIONS_ENV)) continue;
    const m = trimmed.match(new RegExp(`${SANCTIONS_ENV}\\s*[=:]\\s*["']?([^"'\\n#]+)`));
    if (!m) continue;
    const raw = m[1].trim();
    if (raw === '' || raw === '""' || raw === "''") continue;
    if (raw.toLowerCase() === 'none') continue;
    if (raw.startsWith('${') || raw.startsWith('<')) continue;
    if (/[A-Za-z]{2}/.test(raw)) {
      fail(
        `${relative(ROOT, file)}: ${SANCTIONS_ENV}=${raw} — sanctions list content is Class X; ` +
          `ship unset or reviewed-empty (none + source), never a populated default.`,
      );
    }
  }
}

checks++;
if (existsSync(JURISDICTION_SRC)) {
  const j = readFileSync(JURISDICTION_SRC, 'utf8');
  if (/authority\s*:\s*['"]screening['"]/.test(j)) {
    fail('jurisdiction.ts claims authority: screening — business matrix must not satisfy sanctions authority');
  }
} else {
  fail('packages/config/src/jurisdiction.ts missing — cannot prove matrix does not claim screening authority');
}

if (failures.length > 0) {
  console.error(`\n✖ SCREENING CONTENT SCAN FAILED — ${failures.length} finding(s) over ${checks} check(s)\n`);
  for (const f of failures) console.error(`  · ${f}`);
  console.error(
    '\nClass X: list content comes from counsel and the owner. Mechanism only ships empty.\n' +
      'See packages/config/src/screening.ts header.\n',
  );
  process.exit(1);
}

console.log(
  `✓ screening-content-scan clean — ${checks} check(s), ${configFiles.length} config src file(s), ` +
    `${uniqueEnv.length} env/compose candidate(s); list content unshipped (Class X boundary holds)`,
);
process.exit(0);
