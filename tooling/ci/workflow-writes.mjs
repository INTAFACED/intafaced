#!/usr/bin/env node
/**
 * Workflows may not write commit statuses or checks, except where main already lets one.
 *
 * Required checks are posted by GitHub Actions, and every workflow token is GitHub Actions, so a workflow token that may
 * write statuses or checks can stand in for any required check on any head. A workflow that a branch can run in its own
 * copy (push, pull_request, workflow_dispatch and every trigger not in MAIN_COPY_TRIGGERS) may therefore never be granted
 * `statuses: write`, `checks: write` or `write-all`. A workflow that only ever runs main's copy may keep the grants main's
 * copy already holds (ci-review.yml's proof read posts a status no required check reads), and may gain none.
 *
 * The file is read as text, not parsed, so it needs no package; whatever it can't read is refused (fail closed): a
 * permission it can't read as `read` or `none`, a trigger list it can't read, or an escaped key.
 *
 * Two callers:
 *   node tooling/ci/workflow-writes.mjs --pushed <sha>…   .githooks/pre-push: the workflows in each pushed tip, against origin/main
 *   REPO=owner/name HEAD_SHA=<sha> node tooling/ci/workflow-writes.mjs --seal   merge-seal.yml: the workflows on the head
 *     that differ from this checkout (the default branch's), read through the API
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Triggers whose run always uses the default branch's copy of the workflow file, never a branch's. */
export const MAIN_COPY_TRIGGERS = new Set(['pull_request_target', 'workflow_run', 'schedule', 'issue_comment', 'issues']);

/** A workflow file GitHub runs: directly in .github/workflows, .yml or .yaml. */
export const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.ya?ml$/i;

/** The line without its comment: a `#` at the start or after whitespace, outside quotes. */
function uncomment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '\\' && q === '"') i++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

const indent = (l) => /^ */.exec(l)[0].length;
const unquote = (s) => s.trim().replace(/^(["'])(.*)\1$/, '$2');

/**
 * The workflow's lines, comments dropped, each with its 1-based number. A block scalar's text (a `run: |` script) is
 * a string, never a key, so its lines are left out.
 */
function linesOf(text) {
  const out = [];
  let block = null;
  for (const [i, raw] of String(text ?? '')
    .split(/\r?\n/)
    .entries()) {
    if (block !== null && (!raw.trim() || indent(raw) > block)) continue;
    block = null;
    const l = uncomment(raw).replace(/\s+$/, '');
    // Its text is indented past the key's own column (`      - run: |` → past column 8).
    if (/(?:^\s*-|:)\s+[|>][-+0-9]*$/.test(l)) block = /^[\s-]*/.exec(l)[0].length;
    out.push({ n: i + 1, l });
  }
  return out;
}

/**
 * The trigger names under `on:`, or null when they can't be read (then the workflow counts as one a branch can run).
 * Read: `on: name`, `on: [a, b]`, and a block of keys or list items one indent in.
 */
export function triggersOf(text) {
  const lines = linesOf(text);
  const at = lines.flatMap((x, i) => (/^["']?on["']?\s*:/.test(x.l) ? [i] : []));
  if (at.length !== 1) return null;
  const rest = lines[at[0]].l.replace(/^["']?on["']?\s*:/, '').trim();
  const word = /^[a-z_]+$/;
  if (rest) {
    if (word.test(rest)) return [rest];
    const list = /^\[(.*)\]$/.exec(rest);
    if (!list) return null;
    const names = list[1].split(',').map(unquote);
    return names.every((s) => word.test(s)) ? names : null;
  }
  const names = [];
  let depth = null;
  for (const { l } of lines.slice(at[0] + 1)) {
    if (!l.trim()) continue;
    const d = indent(l);
    if (d === 0) break;
    depth ??= d;
    if (d > depth) continue;
    if (d < depth) return null;
    const m = /^\s*(?:-\s*)?["']?([a-z_]+)["']?\s*(:.*)?$/.exec(l);
    if (!m) return null;
    names.push(m[1]);
  }
  return names.length ? names : null;
}

/**
 * Every grant of write access to statuses or checks: `{ scope, what, n }`, scope the job id (or `workflow` above the
 * jobs), what `statuses`, `checks` or `write-all`, n the line. A key it can't read counts as a grant.
 */
export function grantsOf(text) {
  const out = [];
  let inJobs = false;
  let jobDepth = null;
  let scope = 'workflow';
  for (const { n, l } of linesOf(text)) {
    if (!l.trim()) continue;
    const d = indent(l);
    if (d === 0) {
      inJobs = /^["']?jobs["']?\s*:\s*$/.test(l);
      jobDepth = null;
      scope = 'workflow';
    } else if (inJobs) {
      jobDepth ??= d;
      if (d === jobDepth) scope = unquote(l.replace(/:.*$/, '')) || 'workflow';
    }
    if (/(^|[^\w-])write-all([^\w-]|$)/.test(l)) out.push({ scope, what: 'write-all', n });
    for (const m of l.matchAll(/(?:^|[\s{,?-])["']?(statuses|checks)["']?\s*:(?=\s|$)([^,}]*)/g)) {
      if (!['read', 'none'].includes(unquote(m[2]))) out.push({ scope, what: m[1], n });
    }
    if (/^\s*\?\s*["']?(statuses|checks)\b/.test(l)) out.push({ scope, what: 'unreadable key', n });
    if (/"(?:[^"\\]|\\.)*\\(?:[^"\\]|\\.)*"\s*:/.test(l)) out.push({ scope, what: 'escaped key', n });
  }
  return out;
}

/** Whether a branch can run its own copy of this workflow: a trigger outside MAIN_COPY_TRIGGERS, or one it can't read. */
export const runsBranchCopy = (text) => !(triggersOf(text) ?? ['?']).every((t) => MAIN_COPY_TRIGGERS.has(t));

/** The refusals for one workflow file at the head, against main's copy (null or '' when main has none). */
export function judge(path, text, mainText) {
  const grants = grantsOf(text);
  if (!grants.length) return [];
  const branch = runsBranchCopy(text);
  const kept = new Set(branch ? [] : grantsOf(mainText).map((g) => `${g.scope}\0${g.what}`));
  return grants
    .filter((g) => !kept.has(`${g.scope}\0${g.what}`))
    .map(
      (g) =>
        `${path}:${g.n}: ${g.what === 'write-all' ? '`write-all`' : g.what.endsWith('key') ? `an ${g.what}` : `\`${g.what}: write\``} in ${g.scope === 'workflow' ? 'the workflow' : `job \`${g.scope}\``}: ` +
        (branch
          ? 'a workflow a branch can run (any trigger but pull_request_target, workflow_run, schedule, issue_comment, issues) may not write statuses or checks'
          : "a workflow may not gain write access to statuses or checks that main's copy doesn't hold"),
    );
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

/** pre-push: every workflow file in each pushed tip, against origin/main's copy. */
function pushed(shas) {
  const bad = [];
  for (const sha of shas) {
    const files = git('ls-tree', '-z', sha, '--', '.github/workflows/').split('\0').filter(Boolean);
    for (const entry of files) {
      const [meta, path] = entry.split('\t');
      if (!WORKFLOW_FILE.test(path)) continue;
      if (meta.split(' ')[1] !== 'blob' || meta.startsWith('120000')) {
        bad.push(`${path}: not a plain file, so it can't be read`);
        continue;
      }
      let main = '';
      try {
        main = git('show', `refs/remotes/origin/main:${path}`);
      } catch {}
      bad.push(...judge(path, git('show', `${sha}:${path}`), main));
    }
  }
  if (bad.length) FAIL([...new Set(bad)]);
}

/** merge-seal.yml: the workflow files on the head that differ from this checkout (the default branch's). */
async function seal({ repo, head }) {
  if (!repo || !head) throw new Error('REPO and HEAD_SHA are required');
  // Imported here, so the pre-push path needs nothing past node's own modules.
  const { githubFetch, githubToken } = await import('./github-fetch.mjs');
  const get = async (path) => {
    const res = await githubFetch(`https://api.github.com/repos/${repo}/${path}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${githubToken()}` },
    });
    // No folder there is no workflow, but only on a head GitHub has: a head it can't find passes nothing.
    if (res.status === 404 && path.startsWith('contents/')) return (await get(`commits/${head}`)) && [];
    if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
    return res.json();
  };
  const listing = await get(`contents/.github/workflows?ref=${head}`);
  if (!Array.isArray(listing)) throw new Error('.github/workflows on the head is not a folder');
  const bad = [];
  for (const e of listing) {
    if (!WORKFLOW_FILE.test(e.path)) continue;
    if (e.type !== 'file') {
      bad.push(`${e.path}: not a plain file, so it can't be read`);
      continue;
    }
    let main = '';
    let mainSha = '';
    try {
      main = readFileSync(e.path, 'utf8');
      mainSha = git('hash-object', '--', e.path).trim();
    } catch {}
    if (mainSha === e.sha) continue;
    const blob = await get(`git/blobs/${e.sha}`);
    bad.push(...judge(e.path, Buffer.from(blob.content ?? '', 'base64').toString('utf8'), main));
  }
  if (bad.length) FAIL(bad);
  console.log(`no workflow on ${head.slice(0, 12)} gains write access to statuses or checks`);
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
    if (mode === '--pushed') pushed(rest);
    else if (mode === '--seal') await seal({ repo: process.env.REPO, head: process.env.HEAD_SHA });
    else throw new Error('usage: workflow-writes.mjs --pushed <sha>… | --seal');
  } catch (e) {
    FAIL([`can't check the workflows: ${e.message}`]);
  }
}
