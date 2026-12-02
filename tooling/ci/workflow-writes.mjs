#!/usr/bin/env node
/**
 * Workflows may not write commit statuses or checks, except where main already lets one.
 *
 * Required checks are posted by GitHub Actions, and every workflow token is GitHub Actions, so a workflow token that may
 * write statuses or checks can stand in for any required check on any head. A workflow that a branch can run in its own
 * copy (push, pull_request, workflow_dispatch and every trigger not in MAIN_COPY_TRIGGERS) may therefore never be granted
 * `statuses: write`, `checks: write` or `write-all`. A workflow that only ever runs main's copy may keep the grants main's
 * copy (or the branch's merge base with main) already holds, and may gain none.
 *
 * The file is read with a YAML parser (the `yaml` package, YAML 1.2, aliases resolved), never as text. Whatever it can't
 * read is refused: invalid YAML, duplicate keys, a merge key (`<<`), a permission it doesn't know, or a value other than
 * `read` or `none` for statuses and checks.
 *
 * Two callers:
 *   node tooling/ci/workflow-writes.mjs --pushed <sha>…   .githooks/pre-push: every workflow in each pushed tip
 *   REPO=owner/name HEAD_SHA=<sha> PR_NUMBER=<n> WORKFLOW_YAML_DIR=<dir> node tooling/ci/workflow-writes.mjs --seal
 *     merge-seal.yml: each workflow file the pull request changes, at its head, against this checkout (the default branch's);
 *     WORKFLOW_YAML_DIR is where it installs the parser (.github/workflows/merge-seal/package-lock.json) when one is changed
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Triggers whose run always uses the default branch's copy of the workflow file, never a branch's. */
export const MAIN_COPY_TRIGGERS = new Set(['pull_request_target', 'workflow_run', 'schedule', 'issue_comment', 'issues']);

/** A workflow file GitHub runs: directly in .github/workflows, .yml or .yaml. */
export const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.ya?ml$/i;

/** The GITHUB_TOKEN permissions GitHub knows; any other key is refused. */
const PERMISSIONS = new Set([
  'actions',
  'artifact-metadata',
  'attestations',
  'checks',
  'code-quality',
  'contents',
  'copilot-requests',
  'deployments',
  'discussions',
  'drives',
  'id-token',
  'issues',
  'models',
  'packages',
  'pages',
  'pull-requests',
  'repository-projects',
  'security-events',
  'statuses',
  'vulnerability-alerts',
]);

const WRITES = ['statuses', 'checks'];
const READS = ['read', 'none'];

/** The `yaml` package: from the seal's install (WORKFLOW_YAML_DIR) or this checkout's node_modules. */
export async function loadYaml(dir = process.env.WORKFLOW_YAML_DIR) {
  if (dir) return createRequire(resolve(dir, 'package.json'))('yaml');
  try {
    return await import('yaml');
  } catch {
    throw new Error('the `yaml` package is missing: pnpm install --frozen-lockfile --prefer-offline');
  }
}

/** A plain mapping: never an array, nor the Map or Set a `!!omap` or `!!set` tag makes. */
const isMap = (v) => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

/** The grants of write access to statuses or checks in one `permissions:` value (`what` each), or a reason it can't be read. */
function grantsIn(perms) {
  if (perms === undefined || perms === null || perms === 'read-all') return [];
  if (perms === 'write-all') return ['write-all'];
  if (!isMap(perms)) return ['an unreadable permissions value'];
  const out = [];
  for (const [k, v] of Object.entries(perms)) {
    if (!PERMISSIONS.has(k)) out.push(`an unknown permission \`${k}\``);
    else if (typeof v !== 'string') out.push(`an unreadable \`${k}\` value`);
    else if (WRITES.includes(k) && !READS.includes(v)) out.push(k);
  }
  return out;
}

/** Whether any mapping in the tree has a merge key (`<<`), which some YAML readers expand and others don't. */
function hasMergeKey(v, seen = new Set()) {
  if (v === null || typeof v !== 'object' || seen.has(v)) return false;
  seen.add(v);
  if (!Array.isArray(v) && Object.hasOwn(v, '<<')) return true;
  return Object.values(v).some((x) => hasMergeKey(x, seen));
}

/**
 * Keys the parser's own duplicate check can't see: an alias as a key, a key that isn't a string (`true` beside `"true"`),
 * and two keys of one mapping alike but for case (GitHub compares keys that way).
 */
function keysProblem(doc, YAML) {
  let problem = null;
  YAML.visit(doc, {
    Map(_, map) {
      const names = new Set();
      for (const { key } of map.items) {
        if (YAML.isAlias(key)) problem ??= 'it uses an alias as a key';
        else if (!YAML.isScalar(key) || typeof key.value !== 'string') problem ??= 'it holds a key that is not a string';
        else {
          const low = key.value.toLowerCase();
          if (names.has(low)) problem ??= `it holds the key \`${key.value}\` twice`;
          names.add(low);
        }
      }
      return problem ? YAML.visit.BREAK : undefined;
    },
  });
  return problem;
}

/**
 * One workflow file read: `{ triggers, grants }`, triggers null when they can't be read and grants `{ scope, what }`
 * (scope the job id, or null for the workflow's own), or `{ problem }` when the file can't be read at all.
 */
export function readWorkflow(text, YAML) {
  let js;
  try {
    const doc = YAML.parseDocument(String(text ?? ''), { version: '1.2', uniqueKeys: true, merge: false, prettyErrors: false });
    const bad = [...doc.errors, ...doc.warnings][0];
    if (bad) return { problem: `it isn't plain valid YAML (${String(bad.message).split('\n')[0]})` };
    if (doc.directives?.yaml?.version !== '1.2') return { problem: `it asks for YAML ${doc.directives?.yaml?.version}` };
    const keyProblem = keysProblem(doc, YAML);
    if (keyProblem) return { problem: keyProblem };
    js = doc.toJS({ maxAliasCount: 1000 });
  } catch (e) {
    return { problem: `it can't be read as YAML (${String(e.message).split('\n')[0]})` };
  }
  if (!isMap(js)) return { problem: 'it is not a mapping' };
  if (hasMergeKey(js)) return { problem: 'it holds a merge key (`<<`)' };
  // A key GitHub reads, written in another case (`Permissions:`), is refused, never passed as some other key.
  const cased = (obj, names) => Object.keys(obj).find((k) => names.includes(k.toLowerCase()) && k !== k.toLowerCase());
  const odd =
    cased(js, ['on', 'jobs', 'permissions']) ??
    (isMap(js.jobs)
      ? Object.values(js.jobs)
          .filter(isMap)
          .map((j) => cased(j, ['permissions']))
          .find(Boolean)
      : undefined);
  if (odd) return { problem: `it writes the key \`${odd.toLowerCase()}\` as \`${odd}\`` };
  const on = js.on;
  const triggers =
    typeof on === 'string' ? [on] : Array.isArray(on) && on.every((t) => typeof t === 'string') ? on : isMap(on) ? Object.keys(on) : null;
  if (js.jobs !== undefined && !isMap(js.jobs)) return { problem: '`jobs` is not a mapping' };
  const scopes = [[null, js.permissions], ...Object.entries(js.jobs ?? {}).map(([id, j]) => [id, isMap(j) ? j.permissions : j])];
  const grants = scopes.flatMap(([scope, perms]) => grantsIn(perms).map((what) => ({ scope, what })));
  return { triggers, grants };
}

/** Whether a branch can run its own copy of this workflow: a trigger outside MAIN_COPY_TRIGGERS, or triggers it can't read. */
export const runsBranchCopy = (triggers) => !triggers?.length || !triggers.every((t) => MAIN_COPY_TRIGGERS.has(t));

/** The refusals for one workflow file at the head, against the copies whose grants it may keep (main's, the merge base's). */
export function judge(path, text, keptTexts, YAML) {
  const head = readWorkflow(text, YAML);
  if (head.problem) return [`${path}: ${head.problem}, so it can't be checked`];
  if (!head.grants.length) return [];
  const branch = runsBranchCopy(head.triggers);
  const key = (g) => `${g.scope === null ? 'workflow' : `job ${g.scope}`}\0${g.what}`;
  const kept = new Set(branch ? [] : keptTexts.filter(Boolean).flatMap((t) => (readWorkflow(t, YAML).grants ?? []).map(key)));
  return head.grants
    .filter((g) => !kept.has(key(g)))
    .map((g) => {
      const what = WRITES.includes(g.what) ? `\`${g.what}: write\`` : g.what === 'write-all' ? '`write-all`' : g.what;
      const where = g.scope === null ? 'the workflow' : `job \`${g.scope}\``;
      return branch
        ? `${path}: ${what} in ${where}: a workflow a branch can run (any trigger but ${[...MAIN_COPY_TRIGGERS].join(', ')}) may not write statuses or checks`
        : `${path}: ${what} in ${where}: a workflow may not gain write access to statuses or checks that main's copy doesn't hold`;
    });
}

const FAIL = (lines) => {
  console.error(
    `\n  ✖ workflows may not write commit statuses or checks — refused.\n\n${lines.map((l) => `    ${l}`).join('\n')}\n\n` +
      '    Required checks come from GitHub Actions, and any workflow token that can write statuses or checks could stand in\n' +
      "    for one. Drop the grant (read or none), or keep the work in a workflow that runs main's copy alone and already holds it.\n" +
      '    (tooling/ci/workflow-writes.mjs)\n',
  );
  process.exit(1);
};

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
const gitOr = (...a) => {
  try {
    return git(...a);
  } catch {
    return '';
  }
};

/**
 * pre-push: each workflow file in each pushed tip that differs from both origin/main's copy and the merge base's (the
 * others were judged on main), against those copies. The parser loads only when there is one to read.
 */
async function pushed(shas) {
  let YAML;
  const bad = [];
  for (const sha of shas) {
    const base = gitOr('merge-base', sha, 'refs/remotes/origin/main').trim();
    for (const entry of git('ls-tree', '-z', sha, '--', '.github/workflows/').split('\0').filter(Boolean)) {
      const tab = entry.indexOf('\t');
      const [meta, path] = [entry.slice(0, tab), entry.slice(tab + 1)];
      if (!WORKFLOW_FILE.test(path)) continue;
      if (meta.split(' ')[1] !== 'blob' || meta.startsWith('120000')) {
        bad.push(`${path}: not a plain file, so it can't be checked`);
        continue;
      }
      const refs = ['refs/remotes/origin/main', base].filter(Boolean);
      const blob = meta.split(' ')[2];
      if (refs.some((r) => gitOr('rev-parse', `${r}:${path}`).trim() === blob)) continue;
      YAML ??= await loadYaml();
      bad.push(
        ...judge(
          path,
          git('show', `${sha}:${path}`),
          refs.map((r) => gitOr('show', `${r}:${path}`)),
          YAML,
        ),
      );
    }
  }
  if (bad.length) FAIL([...new Set(bad)]);
}

/**
 * The seal's parser, installed into `dir` by npm ci from .github/workflows/merge-seal/package-lock.json (the default
 * branch's, hash-checked), only when a pull request changes a workflow file: no other seal waits on the registry.
 */
function installYaml(dir) {
  if (!dir || existsSync(join(dir, 'node_modules', 'yaml', 'package.json'))) return dir;
  mkdirSync(dir, { recursive: true });
  for (const f of ['package.json', 'package-lock.json']) copyFileSync(join('.github', 'workflows', 'merge-seal', f), join(dir, f));
  execFileSync('npm', ['ci', '--prefix', dir, '--no-audit', '--no-fund', '--ignore-scripts'], { stdio: ['ignore', 'inherit', 'inherit'] });
  return dir;
}

/** merge-seal.yml: each workflow file the pull request changes, at its head, against this checkout (the default branch's). */
async function seal({ repo, head, pr }) {
  if (!repo || !head || !pr) throw new Error('REPO, HEAD_SHA and PR_NUMBER are required');
  const { githubFetch, githubToken } = await import('./github-fetch.mjs');
  const get = async (path) => {
    const res = await githubFetch(`https://api.github.com/repos/${repo}/${path}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${githubToken()}` },
    });
    if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
    return res.json();
  };
  const paths = [];
  for (let page = 1; ; page++) {
    if (page > 30) throw new Error(`#${pr} changes 3,000 files or more, which GitHub can't list whole`);
    const files = await get(`pulls/${pr}/files?per_page=100&page=${page}`);
    if (!Array.isArray(files)) throw new Error(`#${pr}'s files: not a list`);
    paths.push(...files.filter((f) => f?.status !== 'removed' && WORKFLOW_FILE.test(f?.filename ?? '')).map((f) => f.filename));
    if (files.length < 100) break;
  }
  // The files list is the pull request's newest head: read on another head, it judges nothing.
  const now = (await get(`pulls/${pr}`))?.head?.sha;
  if (now !== head) throw new Error(`#${pr} has moved from ${head.slice(0, 12)} to ${String(now).slice(0, 12)}`);
  if (!paths.length) {
    console.log(`#${pr} changes no workflow file on ${head.slice(0, 12)}`);
    return;
  }
  const YAML = await loadYaml(installYaml(process.env.WORKFLOW_YAML_DIR));
  const bad = [];
  for (const path of paths) {
    const at = await get(`contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${head}`);
    if (at?.type !== 'file' || at.encoding !== 'base64' || typeof at.content !== 'string') {
      bad.push(`${path}: not a plain file GitHub returns whole, so it can't be checked`);
      continue;
    }
    let main = '';
    try {
      main = readFileSync(path, 'utf8');
    } catch {}
    bad.push(...judge(path, Buffer.from(at.content, 'base64').toString('utf8'), [main], YAML));
  }
  if (bad.length) FAIL(bad);
  console.log(`#${pr} changes ${paths.length} workflow file(s) on ${head.slice(0, 12)}; none gains write access to statuses or checks`);
}

const isMain = (() => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1] ?? '')).href;
  } catch {
    return false;
  }
})();
if (isMain) {
  const [mode, ...rest] = process.argv.slice(2);
  try {
    if (mode === '--pushed') await pushed(rest);
    else if (mode === '--seal') await seal({ repo: process.env.REPO, head: process.env.HEAD_SHA, pr: process.env.PR_NUMBER });
    else throw new Error('usage: workflow-writes.mjs --pushed <sha>… | --seal');
  } catch (e) {
    FAIL([`can't check the workflows: ${e.message}`]);
  }
}
