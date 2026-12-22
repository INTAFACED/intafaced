// Temporary (project-state#5207): the new gate judges real pull requests in print-only mode, beside what today's gate said.
import { reader, judgePull, linesOf } from './merge-seal.mjs';
import { githubToken } from './github-fetch.mjs';
const repo = process.env.GITHUB_REPOSITORY;
const io = reader(repo, githubToken());
const OTHER = ['pr-checks.yml', 'model-check.yml', 'customer-money-browser.yml', 'look-pr.yml', 'order-path-cx8.yml'];
const APP = 6023382;
const numbers = process.env.PULLS.trim().split(/\s+/).map(Number);
async function one(number) {
  const pull = await io.get(`/repos/${repo}/pulls/${number}`);
  const sha = pull.head.sha;
  const old = await io.get(
    `/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent('CI merge seal')}&app_id=${APP}&filter=latest`,
  );
  const said = old.check_runs.sort((a, b) => b.id - a.id)[0];
  const parent = pull.merged_at ? (await io.get(`/repos/${repo}/commits/${pull.merge_commit_sha}?per_page=1`)).parents[0].sha : null;
  const mine = {
    ...io,
    // main as it stood when a merged one went in
    compare: (a, b) => io.compare(a, b === 'main' && parent ? parent : b),
    // the jobs that move into ci.yml with this change still sit in their own workflows on these commits
    jobs: async (run, attempt) => {
      const jobs = await io.jobs(run, attempt);
      if (attempt || !String(run.path ?? '').endsWith('/ci.yml')) return jobs;
      for (const w of OTHER) {
        const r = (await io.runs(w, sha, 'pull_request').catch(() => [])).sort((a, b) => b.id - a.id)[0];
        if (r) jobs.push(...(await io.jobs(r)));
      }
      return jobs;
    },
  };
  const verdict = await judgePull({ repo, pull, io: mine, token: githubToken() });
  const files = await io.files(number);
  const kind = pull.merged_at ? 'merged' : pull.draft ? 'draft' : 'open';
  return `\n#${number} ${kind} ${sha.slice(0, 9)} ${files?.length ?? '?'} files: ${pull.title.slice(0, 80)}\n  today's gate: ${said ? `${said.status}/${said.conclusion} ${said.output?.title ?? ''}` : 'none'}\n  new gate: ${verdict.state}\n${linesOf(
    verdict,
  )
    .map((l) => `    ${l}`)
    .join('\n')}`;
}
for (let i = 0; i < numbers.length; i += 3)
  for (const out of await Promise.allSettled(numbers.slice(i, i + 3).map(one)))
    console.log(out.status === 'fulfilled' ? out.value : `\nnot judged: ${out.reason?.message}`);
const left = await io.get('/rate_limit').catch(() => null);
console.log(`\nleft of GitHub's hourly budget: ${left?.resources?.core?.remaining} of ${left?.resources?.core?.limit}`);
