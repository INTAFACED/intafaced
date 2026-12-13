#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classify } from './ci-affected.mjs';
import { AUTO_REVERT_BRANCH } from './exact-revert.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { mainRuns, pickBase } from './main-base.mjs';
import { EXCUSE_STEP, JOB, mergedPull, testedIn } from './main-reuse.mjs';
import { refusalDetail } from './refusal.mjs';
import { runJobs } from './run-jobs.mjs';
import {
  affectedPackagesForTask,
  buildRepoImportGraph,
  loadWorkspace,
  packageDirOf,
  posixPath,
  reachTests,
  scanFileExactCrossReads,
} from './workspace-graph.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MAIN_CI_BASENAMES = new Set([
  'ci-affected.mjs',
  'main-reuse.mjs',
  'closure-reuse.mjs',
  'run-targeted-tests.mjs',
  'workspace-graph.mjs',
  'main-base.mjs',
  'test-shards.mjs',
  'gates.mjs',
  'test-env.sh',
  'infra-verdict.mjs',
  'cross-package-reads.mjs',
  'test-read-edges.json',
  'tooling-reach.mjs',
]);

const GLOBAL_TEST_INPUTS = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'turbo.json',
  'tsconfig.base.json',
  '.node-version',
  '.npmrc',
]);

export const isMainCiCode = (file) => {
  const f = posixPath(file);
  if (f === '.github/workflows/ci.yml' || f.startsWith('.github/actions/') || f === 'tooling/scripts/tooling-tests.mjs') return true;
  const parts = f.split('/');
  return parts.length === 3 && parts[0] === 'tooling' && parts[1] === 'ci' && MAIN_CI_BASENAMES.has(parts[2]);
};

export const isGlobalOrRust = (file) => {
  const f = posixPath(file);
  return (
    GLOBAL_TEST_INPUTS.has(f) ||
    isMainCiCode(f) ||
    f.endsWith('.rs') ||
    f === 'Cargo.toml' ||
    f === 'Cargo.lock' ||
    f.startsWith('crates/') ||
    f.startsWith('.cargo/')
  );
};

export const isMovedGlobalForCommit = (movedFile, commitFiles) => {
  const f = posixPath(movedFile);
  if (GLOBAL_TEST_INPUTS.has(f) || isMainCiCode(f)) return true;
  if (f.endsWith('.rs') || f === 'Cargo.toml' || f === 'Cargo.lock' || f.startsWith('crates/') || f.startsWith('.cargo/')) {
    return commitFiles.some((cf) => {
      const p = posixPath(cf);
      return p.endsWith('.rs') || p.startsWith('crates/') || p === 'Cargo.toml' || p === 'Cargo.lock';
    });
  }
  return false;
};

const git = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitOk = (cwd, ...args) => {
  try {
    return git(cwd, ...args);
  } catch {
    return null;
  }
};

async function ghGet(path, { json = true } = {}) {
  const res = await githubFetch(path, {
    headers: { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`GitHub ${res.status} on GET ${path}: not retried${refusalDetail(res.headers, text)}`);
  return json ? JSON.parse(text) : text;
}

export async function inspectCommitPr(repo, commitSha, read = ghGet) {
  const pulls = await read(`/repos/${repo}/commits/${commitSha}/pulls`);
  const pr = mergedPull(pulls, commitSha, repo);
  if (!pr) return { ok: false, why: 'no same-repo pull request merged as this commit' };
  if (AUTO_REVERT_BRANCH.test(pr.head.ref)) return { ok: false, why: 'automatic revert judged fresh on main' };
  const head = pr.head.sha;
  const listed = await read(`/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${head}&event=pull_request&per_page=15`);
  const candidates = (listed.workflow_runs ?? [])
    .filter(
      (r) =>
        r.head_sha === head &&
        r.path === '.github/workflows/ci.yml' &&
        r.head_repository?.full_name === repo &&
        r.status === 'completed' &&
        r.conclusion === 'success',
    )
    .sort((a, b) => b.id - a.id)
    .slice(0, 2);
  if (!candidates.length) return { ok: false, pr, why: `PR #${pr.number} has no completed green CI run on head ${head.slice(0, 10)}` };

  for (const run of candidates) {
    const jobs = (await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, read)) ?? [];
    const affJob = jobs.find((j) => j.name === JOB.tests && j.conclusion === 'success');
    const excused = jobs.find(
      (j) => j.name.startsWith('Tests (') && j.steps?.some((s) => s.name === EXCUSE_STEP && s.conclusion !== 'skipped'),
    );
    if (excused) continue;

    const affLog = affJob ? await read(`/repos/${repo}/actions/jobs/${affJob.id}/logs`, { json: false }).catch(() => null) : null;
    const testsSeen = affLog ? testedIn('tests', affLog) : null;
    if (testsSeen?.head === head) {
      return {
        ok: true,
        pr,
        runId: run.id,
        head,
        testsBase: testsSeen.base,
        testsMerge: testsSeen.merge,
      };
    }
  }
  return { ok: false, pr, why: `PR #${pr.number}: green CI run had excused failures or unreadable tested base` };
}

const PACKAGE_CFG_RE = /(?:^|\/)(?:package\.json|tsconfig[^/]*\.json|vite\.config\.[^/]+|vitest\.[^/]*config\.[^/]+|vitest\.setup\.[^/]+)$/;

export function evaluateClosure({ baseSha, commits, diffFromBase, classification, graph, ws, crossReads, maxTargetedTests = 60 }) {
  if (!baseSha) {
    return {
      testsMode: 'full',
      buildMode: 'full',
      reusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      why: 'no green base (daily full run or first run)',
    };
  }
  const ciCodeFiles = diffFromBase.filter(isMainCiCode);
  if (ciCodeFiles.length) {
    return {
      testsMode: 'fallback',
      buildMode: 'fallback',
      reusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      why: `changes main CI code (${ciCodeFiles.slice(0, 3).join(', ')})`,
    };
  }
  if (commits.length === 1 && commits[0].parent === baseSha && commits[0].prInfo?.ok) {
    const c = commits[0];
    if (c.prInfo.testsBase === c.parent && c.exactTreeMatch) {
      return {
        testsMode: 'reuse',
        buildMode: 'reuse',
        reusedRun: c.prInfo.runId,
        targetedTests: [],
        targetedBuildDirs: [],
        why: `exact-tree reuse from PR #${c.prInfo.pr.number} run ${c.prInfo.runId}`,
      };
    }
  }
  const cls = classification ?? classify(diffFromBase);
  if (!cls.full && !cls.affected && !cls.rust) {
    return {
      testsMode: 'none',
      buildMode: 'none',
      reusedRun: commits[0]?.prInfo?.ok ? commits[0].prInfo.runId : null,
      targetedTests: [],
      targetedBuildDirs: [],
      why: `zero Vitest/Rust inputs changed since ${baseSha.slice(0, 7)} (${diffFromBase.length} file(s))`,
    };
  }
  if (cls.full || cls.rust || diffFromBase.some(isGlobalOrRust)) {
    return {
      testsMode: 'fallback',
      buildMode: 'fallback',
      reusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      why: cls.rust ? 'reaches Rust' : 'full-trigger or global config changed',
    };
  }
  const allPrsVerified =
    commits.length > 0 &&
    commits.length <= 15 &&
    commits.every((c) => c.prInfo?.ok && Array.isArray(c.movedFiles) && c.prBlobsVerified !== false);
  if (allPrsVerified) {
    const anyMovedGlobal = commits.some((c) => c.movedFiles.some((mf) => isMovedGlobalForCommit(mf, c.files)));
    if (!anyMovedGlobal) {
      const interactionTests = new Set();
      const overlapBuildPkgs = new Set();
      let fellBack = false;

      for (const c of commits) {
        const rSelf = reachTests(graph, c.files, { crossReads });
        if (rSelf.fallback) {
          fellBack = true;
          break;
        }
        const movedNonCfg = [];
        const movedCfgPkgs = new Set();
        for (const mf of c.movedFiles) {
          if (PACKAGE_CFG_RE.test(mf)) {
            const p = packageDirOf(mf);
            if (p) {
              for (const dep of affectedPackagesForTask([mf], { ws, task: 'test', crossReads }).dirs) movedCfgPkgs.add(dep);
            } else {
              fellBack = true;
              break;
            }
          } else {
            movedNonCfg.push(mf);
          }
        }
        if (fellBack) break;
        const rMoved = reachTests(graph, movedNonCfg, { crossReads });
        if (rMoved.fallback) {
          fellBack = true;
          break;
        }
        const movedSet = new Set(rMoved.tests);
        for (const t of rSelf.tests) {
          const tPkg = packageDirOf(t);
          if (movedSet.has(t) || (tPkg && movedCfgPkgs.has(tPkg))) interactionTests.add(t);
        }
        const tsSelf = c.files.filter((f) => /\.(?:[cm]?tsx?|json|css)$/.test(f) && !/\.(?:test|spec|compare)\./.test(f));
        const tsMoved = c.movedFiles.filter((f) => /\.(?:[cm]?tsx?|json|css)$/.test(f) && !/\.(?:test|spec|compare)\./.test(f));
        if (tsSelf.length && tsMoved.length) {
          const pSelf = new Set(affectedPackagesForTask(tsSelf, { ws, task: 'typecheck', crossReads }).dirs);
          const pMoved = affectedPackagesForTask(tsMoved, { ws, task: 'typecheck', crossReads }).dirs;
          for (const d of pMoved) if (pSelf.has(d)) overlapBuildPkgs.add(d);
        }
      }

      if (!fellBack) {
        const testsList = [...interactionTests].sort();
        const buildPkgs = [...overlapBuildPkgs].sort();
        const runIds = [...new Set(commits.map((c) => c.prInfo.runId))];
        const primaryRun = runIds[0];

        if (testsList.length === 0 && buildPkgs.length === 0) {
          return {
            testsMode: 'reuse',
            buildMode: 'reuse',
            reusedRun: primaryRun,
            targetedTests: [],
            targetedBuildDirs: [],
            why: `compositional exact-input closure: ${commits.length} PR(s) (${runIds.join(',')}), 0 overlapping tests, 0 overlapping build packages`,
          };
        }

        if (testsList.length <= maxTargetedTests) {
          return {
            testsMode: testsList.length === 0 ? 'reuse' : 'targeted',
            buildMode: buildPkgs.length === 0 ? 'reuse' : 'targeted',
            reusedRun: testsList.length === 0 ? primaryRun : null,
            targetedTests: testsList,
            targetedBuildDirs: buildPkgs,
            why: `compositional interaction set: ${testsList.length} test file(s), ${buildPkgs.length} build/typecheck pkg(s) across ${commits.length} PR(s)`,
          };
        }
      }
    }
  }
  const direct = reachTests(graph, diffFromBase, { crossReads });
  if (!direct.fallback && direct.tests.length > 0 && direct.tests.length <= maxTargetedTests) {
    const pwOnly = diffFromBase.every((f) => f.endsWith('.pw.mjs') || f.endsWith('.md'));
    return {
      testsMode: 'targeted',
      buildMode: pwOnly ? 'none' : 'fallback',
      reusedRun: null,
      targetedTests: direct.tests,
      targetedBuildDirs: [],
      why: `direct module-graph targeted run: ${direct.tests.length} test file(s)${pwOnly ? ' (.pw.mjs only)' : ''}`,
    };
  }

  return {
    testsMode: 'fallback',
    buildMode: 'fallback',
    reusedRun: null,
    targetedTests: [],
    targetedBuildDirs: [],
    why: `wide overlap or unverified PR (${direct.fallback ? direct.reason : `${direct.tests.length} direct tests`})`,
  };
}

const CI_SENSITIVE_ROOT_SCRIPTS = new Set([
  'test',
  'build',
  'typecheck',
  'gates',
  'verify',
  'rust:check',
  'preinstall',
  'install',
  'postinstall',
  'prepare',
]);

export function rootPackageJsonAffectsCi(cwd, fromRef, toRef) {
  try {
    const a = JSON.parse(git(cwd, 'show', `${fromRef}:package.json`));
    const b = JSON.parse(git(cwd, 'show', `${toRef}:package.json`));
    const strip = (pkg) => {
      const copy = { ...pkg };
      if (copy.scripts) {
        const kept = {};
        for (const [k, v] of Object.entries(copy.scripts)) {
          if (CI_SENSITIVE_ROOT_SCRIPTS.has(k) || k.startsWith('scan:') || k.startsWith('test:') || k.startsWith('build:')) kept[k] = v;
        }
        copy.scripts = kept;
      }
      return copy;
    };
    return JSON.stringify(strip(a)) !== JSON.stringify(strip(b));
  } catch {
    return true;
  }
}

export function blobDiff(cwd, fromRef, toRef) {
  if (fromRef === toRef) return [];
  const raw = gitOk(cwd, 'diff', '--name-only', '--no-renames', fromRef, toRef);
  if (raw === null) return null;
  return raw
    .split('\n')
    .filter(Boolean)
    .filter((f) => {
      const p = posixPath(f);
      if (p === 'package.json' && !rootPackageJsonAffectsCi(cwd, fromRef, toRef)) return false;
      return true;
    });
}

export async function decideClosure({ repo, id, sha, root = ROOT, read = ghGet }) {
  const runs = await mainRuns(repo);
  const self = runs.find((r) => String(r.id) === String(id)) ?? {
    id: Number(id) || Number.MAX_SAFE_INTEGER,
    created_at: new Date().toISOString(),
  };
  const contains = (s) => gitOk(root, 'merge-base', '--is-ancestor', s, sha) !== null;
  const basePick = pickBase({ self, head: sha, runs, contains });
  const baseSha = basePick.sha;

  if (!baseSha) {
    return {
      baseSha: null,
      baseWhy: basePick.why,
      testsMode: 'full',
      buildMode: 'full',
      reusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      why: basePick.why,
    };
  }

  const commitShas = (gitOk(root, 'rev-list', '--reverse', `${baseSha}..${sha}`) ?? '').split('\n').filter(Boolean);
  const diffFromBase = blobDiff(root, baseSha, sha);
  if (diffFromBase === null) {
    return {
      baseSha,
      baseWhy: basePick.why,
      testsMode: 'fallback',
      buildMode: 'fallback',
      reusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      why: 'could not diff baseSha..sha',
    };
  }

  const commits = await Promise.all(
    commitShas.slice(0, 16).map(async (cSha) => {
      const parents = (gitOk(root, 'rev-list', '--parents', '-n', '1', cSha) ?? '').split(' ').slice(1);
      if (parents.length !== 1)
        return {
          sha: cSha,
          parent: parents[0] ?? null,
          files: [],
          prInfo: { ok: false, why: 'not a squash merge' },
          movedFiles: null,
          prBlobsVerified: false,
        };
      const parent = parents[0];
      const files = blobDiff(root, parent, cSha) ?? [];
      const prInfo = await inspectCommitPr(repo, cSha, read).catch((e) => ({ ok: false, why: e.message.split('\n')[0] }));
      let movedFiles = null;
      let exactTreeMatch = false;
      let prBlobsVerified = false;
      if (prInfo.ok) {
        if (gitOk(root, 'cat-file', '-e', `${prInfo.testsBase}^{commit}`) === null) {
          gitOk(root, 'fetch', '--no-tags', '--quiet', '--depth=50', '--filter=blob:none', 'origin', prInfo.testsBase);
        }
        const beforeMoved = blobDiff(root, prInfo.testsBase, parent);
        const afterMoved = blobDiff(root, cSha, sha);
        if (beforeMoved !== null && afterMoved !== null) {
          movedFiles = [...new Set([...beforeMoved, ...afterMoved])];
        }
        if (prInfo.testsBase === parent && prInfo.testsMerge) {
          if (gitOk(root, 'cat-file', '-e', `${prInfo.testsMerge}^{commit}`) === null) {
            gitOk(root, 'fetch', '--no-tags', '--quiet', '--filter=blob:none', 'origin', prInfo.testsMerge);
          }
          const tree = gitOk(root, 'rev-parse', `${cSha}^{tree}`);
          exactTreeMatch =
            gitOk(root, 'rev-parse', `${prInfo.testsMerge}^1`, `${prInfo.testsMerge}^2`, `${prInfo.testsMerge}^{tree}`) ===
            [prInfo.testsBase, prInfo.head, tree].join('\n');
          prBlobsVerified = exactTreeMatch;
        } else if (movedFiles !== null) {
          if (gitOk(root, 'cat-file', '-e', `${prInfo.head}^{commit}`) === null) {
            gitOk(root, 'fetch', '--no-tags', '--quiet', '--depth=2', '--filter=blob:none', 'origin', prInfo.head);
          }
          const mergedTree = gitOk(root, 'merge-tree', '--write-tree', prInfo.testsBase, prInfo.head)?.split('\n')[0];
          const movedSet = new Set(movedFiles);
          const unconflicted = files.filter((f) => !movedSet.has(f));
          if (mergedTree && unconflicted.length > 0) {
            const delta = gitOk(root, 'diff', '--name-only', mergedTree, cSha, '--', ...unconflicted);
            prBlobsVerified = delta === '';
          } else if (mergedTree && unconflicted.length === 0) {
            prBlobsVerified = true;
          }
        }
      }
      return { sha: cSha, parent, files, prInfo, movedFiles, exactTreeMatch, prBlobsVerified };
    }),
  );

  const classification = classify(diffFromBase);
  const needsGraph =
    !(
      commits.length === 1 &&
      commits[0].parent === baseSha &&
      commits[0].prInfo?.ok &&
      commits[0].prInfo.testsBase === commits[0].parent &&
      commits[0].exactTreeMatch
    ) &&
    !diffFromBase.some(isMainCiCode) &&
    !classification.full &&
    classification.affected &&
    !classification.rust &&
    !diffFromBase.some(isGlobalOrRust);

  let ws = null;
  let crossReads = [];
  let graph = null;
  if (needsGraph) {
    ws = loadWorkspace(root);
    crossReads = scanFileExactCrossReads(root, ws);
    const allTracked = git(root, 'ls-files', 'apps', 'packages', 'services').split('\n').filter(Boolean);
    graph = buildRepoImportGraph({
      files: allTracked,
      read: (f) => {
        try {
          return readFileSync(`${root}/${f}`, 'utf8');
        } catch {
          return '';
        }
      },
    });
  }

  const verdict = evaluateClosure({ baseSha, commits, diffFromBase, classification, graph, ws, crossReads });
  return { baseSha, baseWhy: basePick.why, diffFromBase, commits, ...verdict };
}

async function main() {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id, GITHUB_SHA: sha, GITHUB_OUTPUT: out } = process.env;
  let answer;
  try {
    answer = await decideClosure({ repo, id, sha });
  } catch (e) {
    answer = {
      baseSha: null,
      testsMode: 'fallback',
      buildMode: 'fallback',
      reusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      why: `closure-reuse could not read GitHub (${String(e.message).split('\n')[0]})`,
    };
  }
  console.log(`closure-reuse: tests=${answer.testsMode} build=${answer.buildMode} (${answer.why})`);
  if (answer.targetedTests?.length)
    console.log(`  targeted tests (${answer.targetedTests.length}): ${answer.targetedTests.slice(0, 10).join(' ')}`);
  if (out) {
    const bare =
      (answer.targetedTests ?? []).length > 0 &&
      (answer.targetedTests ?? []).every((f) => f.startsWith('apps/customer/') || f.startsWith('packages/ui/'));
    appendFileSync(
      out,
      [
        `base_sha=${answer.baseSha ?? ''}`,
        `reused=${answer.reusedRun ?? ''}`,
        `tests_mode=${answer.testsMode}`,
        `build_mode=${answer.buildMode}`,
        `targeted_tests=${JSON.stringify(answer.targetedTests ?? [])}`,
        `targeted_build_dirs=${JSON.stringify(answer.targetedBuildDirs ?? [])}`,
        `targeted_bare=${bare ? 'true' : 'false'}`,
      ].join('\n') + '\n',
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
