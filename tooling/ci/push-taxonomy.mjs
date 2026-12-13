#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { runJobs } from './run-jobs.mjs';
import { reviewReason } from './review-marker.mjs';
import { judgeReason } from './test-judge.mjs';

const DEFAULT_REPO = 'INTAFACED/intafaced';
const RED = /^(?:FAILURE|TIMED_OUT|STARTUP_FAILURE|ACTION_REQUIRED)$/i;

const PR_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: [MERGED], orderBy: { field: UPDATED_AT, direction: DESC }, first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title headRefName createdAt mergedAt
        files(first: 100) { totalCount nodes { path } }
        commits(first: 40) {
          totalCount
          nodes {
            commit {
              oid messageHeadline committedDate
              checkSuites(first: 20) {
                totalCount
                nodes {
                  conclusion
                  workflowRun {
                    databaseId createdAt updatedAt runNumber
                    workflow { name }
                  }
                }
              }
            }
          }
        }
        timelineItems(itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT], first: 15) {
          filteredCount
          nodes { ... on HeadRefForcePushedEvent { createdAt beforeCommit { oid } afterCommit { oid } } }
        }
      }
    }
  }
}`;

function pct(values, p) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))];
}

function mean(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function inc(map, key, n = 1) {
  map.set(key, (map.get(key) ?? 0) + n);
}

function topEntries(map, limit = 25) {
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
}

async function mapLimit(items, concurrency, fn) {
  const out = Array.from({ length: items.length });
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx], idx);
      }
    }),
  );
  return out;
}

async function apiJson(path, token) {
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await githubFetch(path, { headers }, { timeoutMs: 60_000 });
  if (res.status === 403 || res.status === 429) throw new Error(`GitHub ${res.status} on ${path}: stopping`);
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
  return res.json();
}

async function graphql(query, variables, token) {
  const headers = { 'content-type': 'application/json', accept: 'application/vnd.github+json' };
  if (token) headers.authorization = `Bearer ${token}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await githubFetch(
      '/graphql',
      { method: 'POST', headers, body: JSON.stringify({ query, variables }) },
      { timeoutMs: 60_000 },
    );
    if (res.status === 403 || res.status === 429) throw new Error(`GitHub ${res.status} on /graphql: stopping`);
    if (res.status >= 500 && attempt < 2) {
      await new Promise((r) => setTimeout(r, (attempt + 1) * 3_000));
      continue;
    }
    if (!res.ok) throw new Error(`POST /graphql: HTTP ${res.status}`);
    const body = await res.json();
    if (body.errors?.length) throw new Error(`GraphQL error: ${body.errors[0].message}`);
    return body.data;
  }
}

function classifyPr(pr) {
  const commits = (pr.commits?.nodes ?? []).map((n) => n.commit).filter(Boolean);
  const forced = (pr.timelineItems?.nodes ?? []).filter((e) => e?.beforeCommit?.oid);
  const paths = (pr.files?.nodes ?? []).map((f) => f.path);
  const onPr = new Set(commits.map((c) => c.oid));
  const goneOids = [...new Set(forced.map((e) => e.beforeCommit.oid).filter((oid) => !onPr.has(oid)))];

  const heads = [];
  for (const c of commits) {
    const suites = (c.checkSuites?.nodes ?? []).filter((s) => s?.workflowRun?.createdAt);
    if (!suites.length) continue;
    const redWorkflows = [
      ...new Set(suites.filter((s) => RED.test(s.conclusion ?? '')).map((s) => s.workflowRun.workflow?.name ?? 'unknown')),
    ];
    const firstAt = Math.min(...suites.map((s) => Date.parse(s.workflowRun.createdAt)));
    heads.push({ oid: c.oid, firstAt, redWorkflows, suites: suites.length });
  }
  heads.sort((a, b) => a.firstAt - b.firstAt);
  const pushes = Math.max(1, heads.length + goneOids.length);
  const firstHeadReds = heads[0]?.redWorkflows ?? [];
  const firstPushGreen = pushes === 1 && firstHeadReds.length === 0;
  const extraPushCauses = new Set();
  for (let i = 0; i < heads.length - 1; i++) for (const wf of heads[i].redWorkflows) extraPushCauses.add(wf);
  if (pushes > 1 && extraPushCauses.size === 0) extraPushCauses.add(goneOids.length ? 'force-pushed-head' : 'pushed-without-red-ci');

  const needsReview = reviewReason(paths);
  const needsJudge = judgeReason(paths);
  return {
    number: pr.number,
    title: pr.title,
    pushes,
    firstPushGreen,
    extraPushCauses: [...extraPushCauses],
    needsReview: Boolean(needsReview),
    needsReviewReason: needsReview,
    needsJudge: Boolean(needsJudge),
    filesCut: (pr.files?.totalCount ?? 0) > paths.length,
    pathCount: pr.files?.totalCount ?? paths.length,
  };
}

async function mineMergedPrs(repo, limit, token) {
  const [owner, name] = repo.split('/');
  const nodes = [];
  let after = null;
  while (nodes.length < limit) {
    const batch = Math.min(15, limit - nodes.length);
    const data = await graphql(PR_QUERY, { owner, name, first: batch, after }, token);
    const conn = data.repository.pullRequests;
    nodes.push(...(conn.nodes ?? []));
    if (!conn.pageInfo?.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  nodes.sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt));
  const prs = nodes.slice(0, limit).map(classifyPr);
  const pushCounts = prs.map((p) => p.pushes);
  const greenCount = prs.filter((p) => p.firstPushGreen).length;
  const multi = prs.filter((p) => !p.firstPushGreen);
  const wfCounts = new Map();
  for (const p of multi) for (const c of p.extraPushCauses) inc(wfCounts, c);
  const needsReviewCount = prs.filter((p) => p.needsReview).length;
  const needsJudgeCount = prs.filter((p) => p.needsJudge).length;
  const neitherCount = prs.filter((p) => !p.needsReview && !p.needsJudge).length;
  return {
    sample: prs.length,
    firstPushGreenPct: Number(((greenCount / Math.max(1, prs.length)) * 100).toFixed(1)),
    firstPushGreenCount: greenCount,
    multiPushCount: multi.length,
    pushesMean: Number(mean(pushCounts).toFixed(2)),
    pushesP50: pct(pushCounts, 0.5),
    pushesP90: pct(pushCounts, 0.9),
    pushesMax: Math.max(0, ...pushCounts),
    extraPushByWorkflow: Object.fromEntries(topEntries(wfCounts)),
    reviewScope: {
      needsReviewGateOrRoom: needsReviewCount,
      needsTestJudge: needsJudgeCount,
      needsNeitherOpusPass: neitherCount,
      needsNeitherPct: Number(((neitherCount / Math.max(1, prs.length)) * 100).toFixed(1)),
    },
  };
}

function jobBucket(name) {
  if (name.startsWith('Tests (')) return name === 'Tests (changed)' ? 'Tests (changed)' : 'Tests (shard)';
  if (name.startsWith('Rust (')) return 'Rust (part)';
  if (name.startsWith('Look')) return 'Look';
  return name;
}

function classifyTestStep(steps) {
  const failing = steps.find((s) => s.name.startsWith('Failing: '))?.name ?? '';
  const whys = steps.filter((s) => s.name.startsWith('Why: ')).map((s) => s.name);
  const joined = `${failing} ${whys.join(' ')}`;
  if (/render-\d+\.compare|render-record|renders differently/i.test(joined)) return 'Tests: render-record stale';
  if (/timed out/i.test(joined)) return 'Tests: timeout/flake';
  if (/recorded-calls\.test/i.test(joined)) return 'Tests: recorded-calls';
  if (/catalog\.test/i.test(joined)) return 'Tests: ops-desk catalog';
  if (/tokens\.test/i.test(joined)) return 'Tests: ui tokens';
  if (failing) {
    const pkg = /Failed:\s+([a-z0-9_-]+)#test/i.exec(failing)?.[1];
    return pkg ? `Tests: unit (${pkg})` : 'Tests: unit (other)';
  }
  const failedStep = steps.find((s) => s.conclusion === 'failure')?.name ?? 'unknown';
  return `Tests: ${failedStep}`;
}

async function mineFailedCi(repo, limit, token) {
  const runs = [];
  for (let page = 1; runs.length < limit && page <= 5; page++) {
    const r = await apiJson(
      `/repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&status=failure&per_page=100&page=${page}`,
      token,
    );
    const batch = r.workflow_runs ?? [];
    runs.push(...batch);
    if (batch.length < 100) break;
  }
  const sample = runs.slice(0, limit);
  const byJob = new Map();
  const byDetail = new Map();
  const annotationsByJob = new Map();
  await mapLimit(sample, 6, async (run) => {
    const jobs = (await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, (p) => apiJson(p, token))) ?? [];
    const failedJobs = jobs.filter((j) => j.conclusion === 'failure' || j.conclusion === 'timed_out');
    const seenJobs = new Set();
    const seenDetail = new Set();
    for (const j of failedJobs) {
      const bucket = jobBucket(j.name);
      seenJobs.add(bucket);
      const steps = j.steps ?? [];
      if (bucket.startsWith('Tests (')) {
        seenDetail.add(classifyTestStep(steps));
      } else if (
        bucket === 'Rules from main' ||
        bucket === 'Typecheck & build' ||
        bucket === 'Bug test on the base' ||
        bucket === 'Merged with main'
      ) {
        const badSteps = steps.filter((s) => s.conclusion === 'failure').map((s) => s.name);
        for (const s of badSteps.length ? badSteps : ['unknown']) seenDetail.add(`${bucket}: ${s}`);
      } else if (bucket === 'Doctrine gates' || bucket === 'F2 survivors' || bucket === 'CI time') {
        const badSteps = steps.filter((s) => s.conclusion === 'failure').map((s) => s.name);
        try {
          const anns = await apiJson(`/repos/${repo}/check-runs/${j.id}/annotations?per_page=10`, token);
          const real = [
            ...new Set(
              (anns ?? [])
                .filter(
                  (a) =>
                    a.annotation_level === 'failure' && !/^Process completed with exit code \d+\.?$/.test(String(a.message ?? '').trim()),
                )
                .map((a) => a.title || a.message?.slice(0, 60)),
            ),
          ];
          for (const t of real.length ? real : badSteps.length ? badSteps : ['no-annotation']) {
            seenDetail.add(`${bucket}: ${t}`);
            inc(annotationsByJob, `${bucket} | ${t}`);
          }
        } catch {
          seenDetail.add(`${bucket}: ${badSteps[0] ?? 'unread'}`);
        }
      } else {
        const badStep = steps.find((s) => s.conclusion === 'failure')?.name ?? j.conclusion;
        seenDetail.add(`${bucket}: ${badStep}`);
      }
    }
    for (const k of seenJobs) inc(byJob, k);
    for (const k of seenDetail) inc(byDetail, k);
  });
  return {
    sample: sample.length,
    failedJobsPerRun: Object.fromEntries(topEntries(byJob)),
    detailedCauses: Object.fromEntries(topEntries(byDetail, 35)),
  };
}

async function mineCiWallTime(repo, limit, token) {
  const runs = [];
  for (let page = 1; runs.length < limit && page <= 3; page++) {
    const r = await apiJson(
      `/repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&status=completed&per_page=100&page=${page}`,
      token,
    );
    const batch = (r.workflow_runs ?? []).filter((x) => x.conclusion === 'success' || x.conclusion === 'failure');
    runs.push(...batch);
    if ((r.workflow_runs ?? []).length < 100) break;
  }
  const sample = runs.slice(0, limit);
  const runWall = [];
  const longPoles = new Map();
  const jobDurs = new Map();
  const stepDurs = new Map();
  const record = (map, k, s) => {
    if (!Number.isFinite(s) || s < 0) return;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(s);
  };
  await mapLimit(sample, 6, async (run) => {
    const jobs = (await runJobs(`/repos/${repo}/actions/runs/${run.id}/attempts/1/jobs`, (p) => apiJson(p, token))) ?? [];
    const ran = jobs.filter(
      (j) =>
        j.conclusion !== 'skipped' &&
        j.started_at &&
        j.completed_at &&
        j.name !== 'Start the seal' &&
        j.name !== 'CI merge seal' &&
        j.name !== 'CI jobs',
    );
    if (!ran.length) return;
    const minStart = Math.min(...ran.map((j) => Date.parse(j.started_at)));
    const maxEnd = Math.max(...ran.map((j) => Date.parse(j.completed_at)));
    runWall.push(Math.round((maxEnd - minStart) / 1000));
    const pole = ran.reduce((best, j) => (Date.parse(j.completed_at) > Date.parse(best.completed_at) ? j : best), ran[0]);
    inc(longPoles, jobBucket(pole.name));

    for (const j of ran) {
      const bucket = jobBucket(j.name);
      const dur = Math.round((Date.parse(j.completed_at) - Date.parse(j.started_at)) / 1000);
      record(jobDurs, bucket, dur);
      if (
        ['Doctrine gates', 'Typecheck & build', 'Rules from main', 'Affected tests', 'Tests (changed)', 'Tests (shard)'].includes(bucket)
      ) {
        for (const s of j.steps ?? []) {
          if (!s.started_at || !s.completed_at || s.conclusion === 'skipped') continue;
          const sd = Math.round((Date.parse(s.completed_at) - Date.parse(s.started_at)) / 1000);
          if (sd >= 2) record(stepDurs, `${bucket} :: ${s.name}`, sd);
        }
      }
    }
  });
  const summarize = (map) =>
    Object.fromEntries(
      [...map.entries()]
        .map(([k, v]) => [k, { n: v.length, p50: pct(v, 0.5), p90: pct(v, 0.9), max: Math.max(...v) }])
        .sort((a, b) => b[1].p50 - a[1].p50),
    );
  return {
    sample: runWall.length,
    wallSeconds: {
      p50: pct(runWall, 0.5),
      p75: pct(runWall, 0.75),
      p90: pct(runWall, 0.9),
      min: Math.min(...runWall),
      max: Math.max(...runWall),
    },
    longPoleCounts: Object.fromEntries(topEntries(longPoles)),
    jobsSeconds: summarize(jobDurs),
    topStepsSeconds: Object.fromEntries(Object.entries(summarize(stepDurs)).slice(0, 30)),
  };
}

async function mineReviewRuns(repo, limit, token) {
  const r = await apiJson(`/repos/${repo}/actions/workflows/ci-review.yml/runs?per_page=${Math.min(100, limit)}`, token);
  const runs = (r.workflow_runs ?? []).filter((x) => x.status === 'completed').slice(0, limit);
  const byConclusion = new Map();
  const byFailClass = new Map();
  const reviewDurs = [];
  let carriedOrSkipped = 0;
  let judgedCalls = 0;
  let proofReads = 0;
  for (const run of runs) inc(byConclusion, run.conclusion ?? 'unknown');
  const inspect = runs.slice(0, Math.min(40, runs.length));
  await mapLimit(inspect, 6, async (run) => {
    const jobs = (await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, (p) => apiJson(p, token))) ?? [];
    const rev = jobs.find((j) => j.name === 'CI review');
    if (rev && rev.started_at && rev.completed_at) {
      reviewDurs.push(Math.round((Date.parse(rev.completed_at) - Date.parse(rev.started_at)) / 1000));
      const revStep = (rev.steps ?? []).find((s) => s.name === 'Review');
      if (revStep && revStep.started_at && revStep.completed_at) {
        const s = Math.round((Date.parse(revStep.completed_at) - Date.parse(revStep.started_at)) / 1000);
        if (s <= 5) carriedOrSkipped++;
        else judgedCalls++;
      }
      if (rev.conclusion === 'failure') {
        try {
          const anns = await apiJson(`/repos/${repo}/check-runs/${rev.id}/annotations?per_page=10`, token);
          for (const a of anns ?? []) {
            if (a.title === 'CI review findings')
              for (const c of String(a.message ?? '')
                .split(/\s+/)
                .filter(Boolean))
                inc(byFailClass, c);
            else if (a.annotation_level === 'failure') inc(byFailClass, a.title || 'other');
          }
        } catch {}
      }
    }
    const readJob = jobs.find((j) => j.name === 'Proof read' && j.conclusion !== 'skipped');
    if (readJob) proofReads++;
  });
  return {
    sample: runs.length,
    conclusions: Object.fromEntries(topEntries(byConclusion)),
    inspected: inspect.length,
    judgedModelCalls: judgedCalls,
    carriedOrFastSkipped: carriedOrSkipped,
    proofReadJobsRan: proofReads,
    reviewJobSeconds: { p50: pct(reviewDurs, 0.5), p90: pct(reviewDurs, 0.9), max: Math.max(0, ...reviewDurs) },
    failClasses: Object.fromEntries(topEntries(byFailClass)),
  };
}

function formatMarkdown(report) {
  const lines = [
    `# CI & First-Push Taxonomy (${report.repo}, ${report.generatedAt})`,
    '',
    '## 1. Multi-push PR taxonomy',
    `- Sample: ${report.prs.sample} merged PRs`,
    `- First-push green: **${report.prs.firstPushGreenPct}%** (${report.prs.firstPushGreenCount}/${report.prs.sample})`,
    `- Pushes/PR: mean **${report.prs.pushesMean}**, p50 **${report.prs.pushesP50}**, p90 **${report.prs.pushesP90}**, max **${report.prs.pushesMax}**`,
    `- Review scope: ${report.prs.reviewScope.needsNeitherPct}% (${report.prs.reviewScope.needsNeitherOpusPass}/${report.prs.sample}) touch neither gate files, Customer rooms, nor journey tests`,
    '',
    '### Extra-push causes by workflow',
    '| Workflow / cause | Multi-push PRs |',
    '|---|---:|',
    ...Object.entries(report.prs.extraPushByWorkflow).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    `## 2. Failed PR CI runs breakdown (n=${report.failedCi.sample})`,
    '### By failing job',
    '| Job | Failed runs |',
    '|---|---:|',
    ...Object.entries(report.failedCi.failedJobsPerRun).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    '### Detailed failure causes',
    '| Cause | Failed runs |',
    '|---|---:|',
    ...Object.entries(report.failedCi.detailedCauses).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    `## 3. PR CI wall time (attempt 1, n=${report.wallTime.sample})`,
    `- Wall time: p50 **${report.wallTime.wallSeconds.p50}s**, p75 **${report.wallTime.wallSeconds.p75}s**, p90 **${report.wallTime.wallSeconds.p90}s**, max **${report.wallTime.wallSeconds.max}s**`,
    '',
    '### Critical path (long pole) frequency',
    '| Job | Times long pole |',
    '|---|---:|',
    ...Object.entries(report.wallTime.longPoleCounts).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    '### Job duration (seconds)',
    '| Job | n | p50 | p90 | max |',
    '|---|---:|---:|---:|---:|',
    ...Object.entries(report.wallTime.jobsSeconds).map(([k, v]) => `| ${k} | ${v.n} | ${v.p50}s | ${v.p90}s | ${v.max}s |`),
    '',
    '### Slowest steps (seconds)',
    '| Job :: Step | n | p50 | p90 | max |',
    '|---|---:|---:|---:|---:|',
    ...Object.entries(report.wallTime.topStepsSeconds).map(([k, v]) => `| ${k} | ${v.n} | ${v.p50}s | ${v.p90}s | ${v.max}s |`),
    '',
    `## 4. CI Review runs (n=${report.review.sample}, inspected=${report.review.inspected})`,
    `- Conclusions: ${Object.entries(report.review.conclusions)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')}`,
    `- Model calls vs fast carry/skip: ${report.review.judgedModelCalls} model calls, ${report.review.carriedOrFastSkipped} carried/skipped, ${report.review.proofReadJobsRan} proof-read jobs`,
    `- Review job duration: p50 **${report.review.reviewJobSeconds.p50}s**, p90 **${report.review.reviewJobSeconds.p90}s**, max **${report.review.reviewJobSeconds.max}s**`,
    `- Fail classes: ${
      Object.entries(report.review.failClasses)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ') || 'none'
    }`,
  ];
  return `${lines.join('\n')}\n`;
}

async function main(argv) {
  const opt = (flag, fallback) => {
    const i = argv.indexOf(flag);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
  };
  const repo = opt('--repo', DEFAULT_REPO);
  const prsLimit = Number(opt('--prs', 250));
  const failLimit = Number(opt('--fail-runs', 80));
  const ciLimit = Number(opt('--ci-runs', 40));
  const reviewLimit = Number(opt('--review-runs', 100));
  const asJson = argv.includes('--json');
  const token = githubToken();

  const [prs, failedCi, wallTime, review] = await Promise.all([
    mineMergedPrs(repo, prsLimit, token),
    mineFailedCi(repo, failLimit, token),
    mineCiWallTime(repo, ciLimit, token),
    mineReviewRuns(repo, reviewLimit, token),
  ]);
  const report = { repo, generatedAt: new Date().toISOString(), prs, failedCi, wallTime, review };
  process.stdout.write(asJson ? `${JSON.stringify(report, null, 2)}\n` : formatMarkdown(report));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`push-taxonomy: ${e.message}`);
    process.exit(1);
  });
}
