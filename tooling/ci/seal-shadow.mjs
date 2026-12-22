// Temporary (project-state#5207): the new gate judges real pull requests in print-only mode, each pinned to one commit,
// beside what today's gate said about it.
import { changedSince, judgePull, linesOf, pathsOf, reader } from './merge-seal.mjs';
import { githubToken } from './github-fetch.mjs';
const repo = process.env.GITHUB_REPOSITORY;
const io = reader(repo, githubToken());
const MOVED = { 'model-check.yml': 'Model check', 'customer-money-browser.yml': 'Money browser checks' };
const OTHER = ['pr-checks.yml', 'look-pr.yml', 'order-path-cx8.yml', ...Object.keys(MOVED)];
const APP = 6023382;
async function one(spec) {
  const [number, pinned, mainAt] = spec.split(':');
  const live = await io.get(`/repos/${repo}/pulls/${number}`);
  const sha = pinned ? (await io.get(`/repos/${repo}/commits/${pinned}?per_page=1`)).sha : live.head.sha;
  const pull = { ...live, head: { ...live.head, sha } };
  const old = await io.get(
    `/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent('CI merge seal')}&app_id=${APP}&filter=latest`,
  );
  const said = old.check_runs.sort((a, b) => b.id - a.id)[0];
  // main as it stood when a merged one went in, or when the earlier trial read an open one
  const main = mainAt || (live.merged_at ? (await io.get(`/repos/${repo}/commits/${live.merge_commit_sha}?per_page=1`)).parents[0].sha : 'main');
  const files = pathsOf((await changedSince({ repo, base: main, head: sha, get: io.get })).files);
  const absent = [];
  const judged = (withMoved) => ({
    ...io,
    files: async () => files,
    compare: (a, b) => io.compare(a, b === 'main' ? main : b),
    // the jobs that move into ci.yml with this change still sit in their own workflows on these commits
    jobs: async (run, attempt) => {
      const jobs = await io.jobs(run, attempt);
      if (attempt || !String(run.path ?? '').endsWith('/ci.yml')) return jobs;
      for (const w of OTHER) {
        const r = (await io.runs(w, sha, 'pull_request').catch(() => [])).sort((a, b) => b.id - a.id)[0];
        if (r) jobs.push(...(await io.jobs(r)));
        else if (withMoved && MOVED[w] && !jobs.some((j) => j.name === MOVED[w])) {
          absent.push(MOVED[w]);
          jobs.push({ id: 0, name: MOVED[w], conclusion: 'success' });
        }
      }
      return jobs;
    },
  });
  const plain = await judgePull({ repo, pull, io: judged(false), token: githubToken() });
  const moved = plain.state === 'pass' ? plain : await judgePull({ repo, pull, io: judged(true), token: githubToken() });
  const kind = live.merged_at ? 'merged' : live.state;
  return `\n#${number} ${kind} ${sha.slice(0, 9)} ${files.length} files: ${live.title.slice(0, 80)}\n  today's gate: ${said ? `${said.status}/${said.conclusion} ${said.output?.title ?? ''}` : 'none'}\n  new gate, as the earlier trial read it: ${plain.state}\n  new gate, with the moved jobs its path filters skipped counted as green (${[...new Set(absent)].join(', ') || 'none'}): ${moved.state}\n${linesOf(
    moved,
  )
    .map((l) => `    ${l}`)
    .join('\n')}`;
}
const specs = process.env.PULLS.trim().split(/\s+/);
for (let i = 0; i < specs.length; i += 4)
  for (const [k, out] of (await Promise.allSettled(specs.slice(i, i + 4).map(one))).entries())
    console.log(out.status === 'fulfilled' ? out.value : `\n${specs[i + k]} not judged: ${out.reason?.message}`);
const left = await io.get('/rate_limit').catch(() => null);
console.log(`\nleft of GitHub's hourly budget: ${left?.resources?.core?.remaining} of ${left?.resources?.core?.limit}`);
