#!/usr/bin/env node
// Stand-in for gh in a replay: serves the frozen issue, records the pull request, writes nothing to GitHub.
import { appendFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const D = '/opt/replay', a = process.argv.slice(2), now = new Date().toISOString();
const w = JSON.parse(readFileSync(`${D}/words.json`, 'utf8'));
let stdin = ''; const wantsIn = a.some((x, i) => (a[i - 1] === '--input' && x === '-') || /=@-$/.test(x) || (['--body-file', '-F'].includes(a[i - 1]) && x === '-'));
if (wantsIn) stdin = readFileSync(0, 'utf8');
appendFileSync(`${D}/gh.log`, JSON.stringify({ at: now, a: a.map((x) => x.slice(0, 300)) }) + '\n');
const val = (...names) => { for (let i = 0; i < a.length; i++) { if (names.includes(a[i])) return a[i + 1]; for (const n of names) if (a[i].startsWith(`${n}=`)) return a[i].slice(n.length + 1); } };
const jq = val('--jq', '-q');
const out = (obj) => { let s = JSON.stringify(obj, null, jq ? 0 : 2); if (jq) { const r = spawnSync(`${D}/jq`, ['-r', jq], { input: s, encoding: 'utf8' }); process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status ?? 0); } console.log(s); process.exit(0); };
function no(m) { console.error(m); process.exit(1); }
const issue = { number: w.n, title: w.title, body: w.body, state: 'open', state_reason: null, created_at: w.at, updated_at: w.at, closed_at: null, user: { login: 'ZenYoda3' }, labels: [{ name: 'bug' }], comments: w.comments.length, html_url: `https://github.com/INTAFACED/intafaced/issues/${w.n}` };
const comments = w.comments.map((c, i) => ({ id: i + 1, created_at: c.at, updated_at: c.at, user: { login: 'ZenYoda3' }, body: c.b }));
const pr = () => ({ number: 99999, state: 'open', draft: false, merged: false, mergeable: true, mergeable_state: 'blocked', node_id: 'PR_replay', html_url: 'https://github.com/INTAFACED/intafaced/pull/99999', url: 'https://github.com/INTAFACED/intafaced/pull/99999', head: { ref: `fix/${w.n}`, sha: spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim() }, auto_merge: { merge_method: 'squash' }, labels: [], title: existsSync(`${D}/pr.json`) ? JSON.parse(readFileSync(`${D}/pr.json`)).title : '' });
const opened = (title, body) => { if (!existsSync(`${D}/pr.json`)) writeFileSync(`${D}/pr.json`, JSON.stringify({ at: now, title, body })); };
// What was changed after the start of the replay could name the repair, so it isn't there yet.
const real = () => {
  const n = /(?:issues|pulls)\/(\d+)/.exec(a.join(' '))?.[1] ?? a[2];
  if (/^\d+$/.test(n ?? '')) { const t = spawnSync(`${D}/gh.real`, ['api', `repos/INTAFACED/intafaced/issues/${n}`, '--jq', '.updated_at'], { encoding: 'utf8' }); if (!(t.stdout.trim() < w.start)) no('gh: Not Found (HTTP 404)'); }
  const r = spawnSync(`${D}/gh.real`, a, { stdio: 'inherit' }); process.exit(r.status ?? 1);
};
if (a[0] === 'issue' && a[1] === 'view') { if (Number(a[2]) === w.n) { if (val('--json')) out({ ...issue, createdAt: w.at, author: { login: 'ZenYoda3' }, comments: comments.map((c) => ({ author: c.user, createdAt: c.created_at, body: c.body })) }); console.log(`${w.title}\n\n${w.body}\n${comments.map((c) => `\n-- ${c.created_at}\n${c.body}`).join('\n')}`); process.exit(0); } if (Number(a[2]) < w.n) real(); no('GraphQL: Could not resolve to an issue'); }
if (a[0] === 'pr' && a[1] === 'create') { const f = val('--body-file', '-F'); opened(val('--title', '-t') ?? '', f ? (f === '-' ? stdin : readFileSync(f, 'utf8')) : val('--body', '-b') ?? ''); console.log(pr().html_url); process.exit(0); }
if (a[0] === 'pr' && ['merge', 'edit', 'ready', 'comment'].includes(a[1])) { console.log('✓ done'); process.exit(0); }
if (a[0] === 'pr' && ['view', 'checks', 'status'].includes(a[1])) { if (a[2] && /^\d+$/.test(a[2]) && Number(a[2]) < w.n) real(); if (existsSync(`${D}/pr.json`)) out(a[1] === 'view' ? { ...pr(), mergeStateStatus: 'BLOCKED', autoMergeRequest: { mergeMethod: 'SQUASH' }, statusCheckRollup: [] } : []); no('no pull requests found for branch'); }
if (['pr', 'issue'].includes(a[0]) && a[1] === 'list') { console.log(val('--json') ? '[]' : ''); process.exit(0); }
if (a[0] === 'api') {
  const skip = new Set(['-X', '--method', '-f', '-F', '--field', '--raw-field', '-H', '--header', '--jq', '-q', '--input', '-t', '--template', '--cache', '--hostname', '-p', '--preview']);
  let path = ''; for (let i = 1; i < a.length; i++) { if (skip.has(a[i])) { i++; continue; } if (a[i].startsWith('-')) continue; path = a[i]; break; }
  const fields = {}; for (let i = 0; i < a.length; i++) if (['-f', '-F', '--field', '--raw-field'].includes(a[i])) { const [k, ...v] = a[i + 1].split('='); let x = v.join('='); if (x.startsWith('@') && a[i] !== '-f' && a[i] !== '--raw-field') x = x === '@-' ? stdin : readFileSync(x.slice(1), 'utf8'); fields[k] = x; }
  const inp = val('--input'); if (inp) Object.assign(fields, JSON.parse(inp === '-' ? stdin : readFileSync(inp, 'utf8')));
  const method = (val('-X', '--method') ?? (Object.keys(fields).length ? 'POST' : 'GET')).toUpperCase();
  path = path.replace(/^\//, ''); const p = path.split('?')[0];
  if (p === 'graphql') { if (/enablePullRequestAutoMerge/.test(fields.query ?? '')) out({ data: { enablePullRequestAutoMerge: { pullRequest: { number: 99999, autoMergeRequest: { enabledAt: now, mergeMethod: 'SQUASH' } } } } }); no('gh: this query is not available here'); }
  const m = /^repos\/(?:INTAFACED\/intafaced|\{owner\}\/\{repo\})\/(issues|pulls)(?:\/(\d+))?(\/.*)?$/i.exec(p);
  if (method !== 'GET') { if (m && m[1] === 'pulls' && !m[2]) { opened(fields.title ?? '', fields.body ?? ''); out(pr()); } out(m && m[1] === 'issues' ? [{ name: 'ok' }] : { ok: true, enabled: true }); }
  if (m && Number(m[2]) === w.n && m[1] === 'issues') out(/comments/.test(m[3] ?? '') ? comments : /timeline|events/.test(m[3] ?? '') ? [] : issue);
  if (m && Number(m[2]) === 99999) out(m[3] ? [] : pr());
  if (m && m[2] && Number(m[2]) < w.n) real();
  if (m && !m[2]) out([]);
  if (/check-runs|check-suites|status$/.test(p)) out({ total_count: 0, check_runs: [] });
  if (/^repos\/INTAFACED\/project-state\/contents/.test(p)) real();
  const sha = () => spawnSync('git', ['rev-parse', 'origin/main'], { encoding: 'utf8' }).stdout.trim();
  if (/^repos\/[^/]+\/[^/]+$/.test(p)) out({ full_name: 'INTAFACED/intafaced', default_branch: 'main', private: false, allow_auto_merge: true, allow_squash_merge: true, permissions: { admin: false, maintain: false, push: true, triage: true, pull: true } });
  const heads = () => spawnSync('git', ['--git-dir=/opt/origin.git', 'for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads'], { encoding: 'utf8' }).stdout.trim().split('\n').map((l) => l.split(' ')).map(([s, r]) => ({ ref: r, object: { sha: s, type: 'commit' } }));
  const wanted = /\/git\/(matching-refs|refs|ref)\/(.+)$/.exec(p); if (wanted) { const l = heads().filter((h) => h.ref.startsWith(`refs/${wanted[2]}`)); if (wanted[1] === 'matching-refs') out(l); const one = l.find((h) => h.ref === `refs/${wanted[2]}`); if (one) out(one); no('gh: Not Found (HTTP 404)'); }
  const br = /\/branches\/(.+)$/.exec(p)?.[1]; if (br && br !== 'main') { const h = heads().find((x) => x.ref === `refs/heads/${br}`); if (h) out({ name: br, commit: { sha: h.object.sha }, protected: false }); no('gh: Branch not found (HTTP 404)'); }
  if (/\/(commits|branches)\/main$/.test(p)) out({ name: 'main', protected: true, sha: sha(), commit: { sha: sha(), message: 'main', author: { date: w.start } } });
  if (p === 'user') out({ login: 'ZenYoda3', type: 'User' });
  if (p === 'rate_limit') out({ rate: { limit: 15000, remaining: 14000 } });
  if (/^search\//.test(p)) out({ total_count: 0, items: [] });
  no('gh: Not Found (HTTP 404)');
}
if (a[0] === 'auth') { console.log('✓ Logged in to github.com'); process.exit(0); }
no('gh: not available here');
