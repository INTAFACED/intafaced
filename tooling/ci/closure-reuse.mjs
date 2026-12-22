#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AHEAD_JOB_FILES, classify, isGateOnlyTooling, isLintAllowlistJson, isRustFile, narrowed, readEdges } from './ci-affected.mjs';
import { AUTO_REVERT_BRANCH } from './exact-revert.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { mainRuns, pickBase } from './main-base.mjs';
import { EXCUSE_STEP, JOB, mergedPull, testedIn } from './main-reuse.mjs';
import { refusalDetail } from './refusal.mjs';
import { runJobs } from './run-jobs.mjs';
import { EVM_PACKAGES, JAVA_PACKAGES } from './test-shards.mjs';
import { readerFilesOf, readersOf } from './tooling-reach.mjs';
import {
  affectedPackagesForTask,
  affectedToolingTests,
  buildRepoImportGraph,
  isNonVitestFile,
  loadWorkspace,
  packageDirOf,
  posixPath,
  reachTests,
  scanFileExactCrossReads,
  scopeFilesForGraph,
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
  return GLOBAL_TEST_INPUTS.has(f) || isMainCiCode(f) || AHEAD_JOB_FILES.includes(f) || isRustFile(f);
};

export const isMovedGlobalForCommit = (movedFile, commitFiles) => {
  const f = posixPath(movedFile);
  if (GLOBAL_TEST_INPUTS.has(f) || isMainCiCode(f) || AHEAD_JOB_FILES.includes(f)) return true;
  if (isRustFile(f)) return commitFiles.some((cf) => isRustFile(cf));
  return false;
};

export const isMetaGateInput = (file) => {
  const f = posixPath(file);
  if (isGateOnlyTooling(f)) return false;
  const parts = f.split('/');
  return (parts[0] === 'tooling' && parts[1] === 'ci') || f.startsWith('packages/money-math/');
};

const TOOLING_SCOPE_EXACT = new Set([
  ...GLOBAL_TEST_INPUTS,
  '.oxlintrc.json',
  'AGENTS.md',
  'CLAUDE.md',
  'docs/roadmap/journeys.json',
  'docs/roadmap/slices.json',
  'docs/runbooks/journey-baseline.json',
  'docker-compose.yml',
  'docker-compose.apps.yml',
  '.env.example',
]);

export const isToolingScopeFile = (file) => {
  const f = posixPath(file);
  return (
    TOOLING_SCOPE_EXACT.has(f) ||
    f.startsWith('tooling/') ||
    f.startsWith('.github/') ||
    f.startsWith('.claude/') ||
    f.startsWith('apps/customer/tests/real-app/') ||
    f.endsWith('/gates.mjs')
  );
};

const matchesPrefix = (file, prefix) => {
  const f = posixPath(file);
  const p = posixPath(prefix);
  return p.endsWith('/') ? f === p.slice(0, -1) || f.startsWith(p) : f === p || f.startsWith(`${p}/`);
};

export function nonVitestToolingSet(files, { edges, readers, tree } = {}) {
  const list = [...new Set((files || []).map(posixPath).filter(Boolean))];
  const out = new Set();
  const gateOnly = list.filter(isGateOnlyTooling);
  if (gateOnly.length) {
    const gateEdges = edges ?? readEdges([], { tree });
    const allReads = Object.values(gateEdges).flat();
    const allowlists = gateOnly.filter(isLintAllowlistJson);
    const allowReaders = allowlists.length ? new Set(Object.values(readers ?? readersOf(allowlists, tree)).flat()) : new Set();
    for (const f of gateOnly) {
      if (isLintAllowlistJson(f)) {
        if (!allowReaders.has(f)) out.add(f);
      } else if (!allReads.some((d) => matchesPrefix(f, d))) {
        out.add(f);
      }
    }
  }
  const narrow = narrowed(list, { tree });
  if (narrow.length) {
    const narrowReaders = readers ?? readersOf(narrow, tree);
    const allRead = new Set(Object.values(narrowReaders).flat());
    for (const f of narrow) {
      if (!allRead.has(f)) out.add(f);
    }
  }
  return out;
}

export function narrowedReaderFiles(files, { readerFiles, tree } = {}) {
  const list = [...new Set((files || []).map(posixPath).filter(Boolean))];
  const narrow = narrowed(list, { tree });
  if (!narrow.length) return {};
  return readerFiles ?? readerFilesOf(narrow, tree);
}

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

export function parseMergedWithMain(log) {
  const text = String(log ?? '');
  const m = /main moved from ([0-9a-f]{40}) to ([0-9a-f]{40}) since this change was tested/.exec(text);
  if (!m) return null;
  const zeroOverlap = /both reach 0 test files, 0 browser specs and the types of nothing/.test(text);
  const passedTogether = /the change and main as it is now pass together/.test(text);
  const excused = /Main fails this alone/.test(text);
  if (excused || (!zeroOverlap && !passedTogether)) return null;
  return { from: m[1], base: m[2] };
}

export function isPrRunGreenForReuse(run, jobs) {
  if (run.status === 'completed' && run.conclusion === 'success') return true;
  if (run.status !== 'in_progress') return false;
  if (!Array.isArray(jobs) || jobs.length === 0) return false;
  const ciJobs = jobs.find((j) => j.name === 'CI jobs');
  if (ciJobs?.status !== 'completed' || ciJobs.conclusion !== 'success') return false;
  return jobs.every(
    (j) => j.name === 'Start the seal' || (j.status === 'completed' && (j.conclusion === 'success' || j.conclusion === 'skipped')),
  );
}

export function mergedCoveredPackages(root = ROOT) {
  try {
    const pkg = JSON.parse(readFileSync(`${root}/apps/customer/package.json`, 'utf8'));
    const deps = Object.keys(pkg.dependencies ?? {})
      .filter((d) => d.startsWith('@intafaced/'))
      .map((d) => `packages/${d.split('/')[1]}`);
    return new Set(['apps/customer', ...deps]);
  } catch {
    return new Set();
  }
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
        ((r.status === 'completed' && r.conclusion === 'success') || r.status === 'in_progress'),
    )
    .sort((a, b) => b.id - a.id)
    .slice(0, 2);
  if (!candidates.length) return { ok: false, pr, why: `PR #${pr.number} has no completed green CI run on head ${head.slice(0, 10)}` };

  for (const run of candidates) {
    const jobs = (await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, read)) ?? [];
    if (!isPrRunGreenForReuse(run, jobs)) continue;
    const affJob = jobs.find((j) => j.name === JOB.tests && j.conclusion === 'success');
    const gatesJob = jobs.find((j) => j.name === JOB.gates && j.conclusion === 'success');
    const mergedJob = jobs.find(
      (j) =>
        j.name === 'Merged with main' &&
        j.conclusion === 'success' &&
        j.steps?.some((s) => s.name === 'What the change and newer main both reach' && s.conclusion === 'success'),
    );
    const excused = jobs.find(
      (j) => j.name.startsWith('Tests (') && j.steps?.some((s) => s.name === EXCUSE_STEP && s.conclusion !== 'skipped'),
    );
    if (excused) continue;
    const toolingJobs = jobs.filter((j) => /^Tooling tests \(.+\)$/.test(j.name ?? ''));
    const toolingOk =
      toolingJobs.length > 0 &&
      ['1/4', '2/4', '3/4', '4/4'].every((sh) => toolingJobs.some((j) => j.name === `Tooling tests (${sh})` && j.conclusion === 'success'));

    const [affLog, gatesLog, mergedLog] = await Promise.all([
      affJob ? read(`/repos/${repo}/actions/jobs/${affJob.id}/logs`, { json: false }).catch(() => null) : null,
      gatesJob ? read(`/repos/${repo}/actions/jobs/${gatesJob.id}/logs`, { json: false }).catch(() => null) : null,
      mergedJob ? read(`/repos/${repo}/actions/jobs/${mergedJob.id}/logs`, { json: false }).catch(() => null) : null,
    ]);
    const testsSeen = affLog ? testedIn('tests', affLog) : null;
    const gatesSeen = gatesLog ? testedIn('gates', gatesLog) : null;
    const mergedSeen = mergedLog ? parseMergedWithMain(mergedLog) : null;
    if (testsSeen?.head === head) {
      return {
        ok: true,
        pr,
        runId: run.id,
        head,
        testsBase: testsSeen.base,
        testsMerge: testsSeen.merge,
        mergedBase: mergedSeen && mergedSeen.from === testsSeen.base ? mergedSeen.base : null,
        gatesBase: gatesSeen?.head === head ? gatesSeen.base : null,
        gatesOk: Boolean(gatesJob && gatesSeen?.head === head),
        toolingOk: Boolean(gatesJob && toolingOk),
      };
    }
  }
  return { ok: false, pr, why: `PR #${pr.number}: green CI run had excused failures or unreadable tested base` };
}

const PACKAGE_CFG_RE = /(?:^|\/)(?:package\.json|tsconfig[^/]*\.json|vite\.config\.[^/]+|vitest\.[^/]*config\.[^/]+|vitest\.setup\.[^/]+)$/;

export function evaluateClosure({
  baseSha,
  commits,
  diffFromBase,
  classification,
  graph,
  ws,
  crossReads,
  nonVitestIgnored = null,
  readerFiles = null,
  toolingTarget = { mode: 'full', files: [] },
  toolingTargetsOf = null,
  mergedCoveredPkgs = null,
  maxTargetedTests = 120,
}) {
  if (!baseSha) {
    return {
      testsMode: 'full',
      buildMode: 'full',
      gatesMode: 'full',
      toolingMode: 'full',
      reusedRun: null,
      gatesReusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      toolingFiles: [],
      why: 'no green base (daily full run or first run)',
    };
  }
  const ciCodeFiles = diffFromBase.filter(isMainCiCode);
  if (ciCodeFiles.length) {
    return {
      testsMode: 'fallback',
      buildMode: 'fallback',
      gatesMode: 'full',
      toolingMode: toolingTarget.mode,
      reusedRun: null,
      gatesReusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      toolingFiles: toolingTarget.files,
      why: `changes main CI code (${ciCodeFiles.slice(0, 3).join(', ')})`,
    };
  }
  const metaTouched = diffFromBase.some(isMetaGateInput);
  const defaultGatesMode = metaTouched ? 'full' : 'fast';
  const gatesExactSingle =
    commits.length === 1 &&
    commits[0].parent === baseSha &&
    commits[0].prInfo?.ok &&
    commits[0].prInfo.gatesOk &&
    commits[0].prInfo.gatesBase === commits[0].parent &&
    commits[0].exactGatesTreeMatch;
  const toolingDiffFiles = diffFromBase.filter(isToolingScopeFile);
  const toolingCommits = commits.filter((c) => (c.files ?? []).some(isToolingScopeFile));
  const coveredToolingFiles = new Set(toolingCommits.flatMap((c) => (c.files ?? []).filter(isToolingScopeFile)));
  const toolingCommitsVerified =
    commits.length > 0 &&
    commits.length <= 15 &&
    toolingDiffFiles.length > 0 &&
    toolingDiffFiles.every((f) => coveredToolingFiles.has(f)) &&
    toolingCommits.every((c) => c.prInfo?.ok && c.prInfo.toolingOk && c.prBlobsVerified !== false);
  const prCoversTooling =
    toolingCommitsVerified &&
    toolingCommits.every(
      (c) =>
        (commits.length === 1 && gatesExactSingle) ||
        (Array.isArray(c.movedFiles) &&
          c.movedFiles.every((f) => !isToolingScopeFile(f)) &&
          (c.toolingMovedFiles === undefined ||
            (Array.isArray(c.toolingMovedFiles) && c.toolingMovedFiles.every((f) => !isToolingScopeFile(f))))),
    );
  let resolvedToolingMode = prCoversTooling ? 'skip' : toolingTarget.mode;
  let resolvedToolingFiles = prCoversTooling ? [] : toolingTarget.files;
  if (!prCoversTooling && toolingCommitsVerified && typeof toolingTargetsOf === 'function') {
    let toolingFellBack = false;
    const interactionTooling = new Set();
    for (const c of toolingCommits) {
      const movedList = c.toolingMovedFiles !== undefined ? c.toolingMovedFiles : c.movedFiles;
      if (!Array.isArray(movedList)) {
        toolingFellBack = true;
        break;
      }
      const movedTooling = movedList.filter(isToolingScopeFile);
      if (!movedTooling.length) continue;
      const selfT = toolingTargetsOf(c.files.filter(isToolingScopeFile));
      const movedT = toolingTargetsOf(movedTooling);
      if (selfT.mode === 'skip' || movedT.mode === 'skip') continue;
      if (selfT.mode === 'full' && movedT.mode === 'full') {
        toolingFellBack = true;
        break;
      }
      if (selfT.mode === 'full') {
        for (const f of movedT.files) interactionTooling.add(f);
      } else if (movedT.mode === 'full') {
        for (const f of selfT.files) interactionTooling.add(f);
      } else {
        const movedSet = new Set(movedT.files);
        for (const f of selfT.files) if (movedSet.has(f)) interactionTooling.add(f);
      }
    }
    if (!toolingFellBack) {
      const list = [...interactionTooling].sort();
      if (list.length === 0) {
        resolvedToolingMode = 'skip';
        resolvedToolingFiles = [];
      } else if (list.length <= 80) {
        resolvedToolingMode = 'targeted';
        resolvedToolingFiles = list;
      }
    }
  }

  if (commits.length === 1 && commits[0].parent === baseSha && commits[0].prInfo?.ok) {
    const c = commits[0];
    if (c.prInfo.testsBase === c.parent && c.exactTreeMatch) {
      return {
        testsMode: 'reuse',
        buildMode: 'reuse',
        gatesMode: gatesExactSingle ? 'reuse' : defaultGatesMode,
        toolingMode: resolvedToolingMode,
        reusedRun: c.prInfo.runId,
        gatesReusedRun: gatesExactSingle ? c.prInfo.runId : null,
        targetedTests: [],
        targetedBuildDirs: [],
        toolingFiles: resolvedToolingFiles,
        why: `exact-tree reuse from PR #${c.prInfo.pr.number} run ${c.prInfo.runId}`,
      };
    }
  }
  const cls = classification ?? classify(diffFromBase);
  if (!cls.full && !cls.affected && !cls.rust) {
    return {
      testsMode: 'none',
      buildMode: 'none',
      gatesMode: gatesExactSingle ? 'reuse' : defaultGatesMode,
      toolingMode: resolvedToolingMode,
      reusedRun: commits[0]?.prInfo?.ok ? commits[0].prInfo.runId : null,
      gatesReusedRun: gatesExactSingle ? commits[0].prInfo.runId : null,
      targetedTests: [],
      targetedBuildDirs: [],
      toolingFiles: resolvedToolingFiles,
      why: `zero Vitest/Rust inputs changed since ${baseSha.slice(0, 7)} (${diffFromBase.length} file(s))`,
    };
  }
  if (cls.rust || diffFromBase.some(isGlobalOrRust)) {
    return {
      testsMode: 'fallback',
      buildMode: 'fallback',
      gatesMode: gatesExactSingle ? 'reuse' : defaultGatesMode,
      toolingMode: resolvedToolingMode,
      reusedRun: null,
      gatesReusedRun: gatesExactSingle ? commits[0].prInfo.runId : null,
      targetedTests: [],
      targetedBuildDirs: [],
      toolingFiles: resolvedToolingFiles,
      why: cls.rust ? 'reaches Rust' : 'global config or Rust file changed',
    };
  }
  const allScopeFiles = [...diffFromBase, ...commits.flatMap((c) => [...(c.files ?? []), ...(c.movedFiles ?? [])])];
  const ignoreFiles = nonVitestIgnored ?? nonVitestToolingSet(allScopeFiles);
  const mappedReaders = readerFiles ?? narrowedReaderFiles(allScopeFiles);
  const readerDirsFor = (files) => [
    ...new Set(
      (files ?? [])
        .flatMap((f) => mappedReaders[posixPath(f)] ?? [])
        .map((rf) => packageDirOf(rf))
        .filter(Boolean),
    ),
  ];
  const coveredPkgs = mergedCoveredPkgs instanceof Set ? mergedCoveredPkgs : new Set(mergedCoveredPkgs ?? []);
  const externalCrossRead = (file) => {
    const f = posixPath(file);
    return (crossReads ?? []).some((e) => {
      const testPkg = packageDirOf(e.testFile);
      if (!testPkg || coveredPkgs.has(testPkg)) return false;
      return e.targets.some((t) => matchesPrefix(f, t));
    });
  };
  const effectiveMovedFor = (c) => {
    if (
      !c.mergedBlobsVerified ||
      !Array.isArray(c.mergedCoveredDelta) ||
      !Array.isArray(c.postMergedMovedFiles) ||
      coveredPkgs.size === 0
    ) {
      return c.movedFiles;
    }
    const delta = c.mergedCoveredDelta;
    if (delta.some((mf) => isMovedGlobalForCommit(mf, c.files) || PACKAGE_CFG_RE.test(mf) || isRustFile(mf))) {
      return c.movedFiles;
    }
    const coveredInput = (f) => {
      const p = posixPath(f);
      if (ignoreFiles.has(p) || isNonVitestFile(p) || p.endsWith('.md') || p.endsWith('.pw.mjs')) return true;
      if ((mappedReaders[p] ?? []).some((rf) => !coveredPkgs.has(packageDirOf(rf)))) return false;
      const pkg = packageDirOf(p);
      return Boolean(pkg && coveredPkgs.has(pkg) && !externalCrossRead(p));
    };
    if (c.files.every(coveredInput) && delta.every(coveredInput)) {
      return c.postMergedMovedFiles;
    }
    return c.movedFiles;
  };
  const allPrsVerified =
    commits.length > 0 &&
    commits.length <= 15 &&
    commits.every((c) => c.prInfo?.ok && Array.isArray(c.movedFiles) && c.prBlobsVerified !== false);
  if (allPrsVerified) {
    const effectiveByCommit = commits.map((c) => ({ c, moved: effectiveMovedFor(c) }));
    const anyMovedGlobal = effectiveByCommit.some(({ c, moved }) => moved.some((mf) => isMovedGlobalForCommit(mf, c.files)));
    if (!anyMovedGlobal) {
      const interactionTests = new Set();
      const overlapBuildPkgs = new Set();
      let fellBack = false;

      for (const { c, moved } of effectiveByCommit) {
        const rSelf = reachTests(graph, c.files, { crossReads, ignoreFiles, readerFiles: mappedReaders });
        if (rSelf.fallback) {
          fellBack = true;
          break;
        }
        const movedNonCfg = [];
        const movedCfgPkgs = new Set();
        for (const mf of moved) {
          if (isRustFile(mf) && !/^(?:apps|services|packages)\//.test(posixPath(mf))) continue;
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
        const rMoved = reachTests(graph, movedNonCfg, { crossReads, ignoreFiles, readerFiles: mappedReaders });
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
        const tsMoved = moved.filter((f) => /\.(?:[cm]?tsx?|json|css)$/.test(f) && !/\.(?:test|spec|compare)\./.test(f));
        const extraSelf = readerDirsFor(c.files);
        const extraMoved = readerDirsFor(moved);
        if ((tsSelf.length || extraSelf.length) && (tsMoved.length || extraMoved.length)) {
          const pSelf = new Set(affectedPackagesForTask(tsSelf, { ws, task: 'typecheck', crossReads, extraDirs: extraSelf }).dirs);
          const pMoved = affectedPackagesForTask(tsMoved, { ws, task: 'typecheck', crossReads, extraDirs: extraMoved }).dirs;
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
            gatesMode: gatesExactSingle ? 'reuse' : defaultGatesMode,
            toolingMode: resolvedToolingMode,
            reusedRun: primaryRun,
            gatesReusedRun: gatesExactSingle ? commits[0].prInfo.runId : null,
            targetedTests: [],
            targetedBuildDirs: [],
            toolingFiles: resolvedToolingFiles,
            why: `compositional exact-input closure: ${commits.length} PR(s) (${runIds.join(',')}), 0 overlapping tests, 0 overlapping build packages`,
          };
        }

        if (testsList.length <= maxTargetedTests) {
          return {
            testsMode: testsList.length === 0 ? 'reuse' : 'targeted',
            buildMode: buildPkgs.length === 0 ? 'reuse' : 'targeted',
            gatesMode: gatesExactSingle ? 'reuse' : defaultGatesMode,
            toolingMode: resolvedToolingMode,
            reusedRun: testsList.length === 0 ? primaryRun : null,
            gatesReusedRun: gatesExactSingle ? commits[0].prInfo.runId : null,
            targetedTests: testsList,
            targetedBuildDirs: buildPkgs,
            toolingFiles: resolvedToolingFiles,
            why: `compositional interaction set: ${testsList.length} test file(s), ${buildPkgs.length} build/typecheck pkg(s) across ${commits.length} PR(s)`,
          };
        }
      }
    }
  }
  const direct = cls.full
    ? { fallback: true, reason: 'full-trigger without verified PR closure', tests: [] }
    : reachTests(graph, diffFromBase, { crossReads, ignoreFiles, readerFiles: mappedReaders });
  if (!direct.fallback && direct.tests.length <= maxTargetedTests) {
    const pwOnly = diffFromBase.every((f) => f.endsWith('.pw.mjs') || f.endsWith('.md'));
    const tsDiff = diffFromBase.filter((f) => /\.(?:[cm]?tsx?|json|css)$/.test(f) && !isNonVitestFile(f));
    const extraDirect = readerDirsFor(diffFromBase);
    let buildMode = 'none';
    let targetedBuildDirs = [];
    if (!pwOnly && (tsDiff.length || extraDirect.length)) {
      if (ws) {
        const dirs = affectedPackagesForTask(tsDiff, { ws, task: 'typecheck', crossReads, extraDirs: extraDirect }).dirs;
        if (dirs.length === 0) buildMode = 'none';
        else if (dirs.length <= 8) {
          buildMode = 'targeted';
          targetedBuildDirs = dirs;
        } else {
          buildMode = 'fallback';
        }
      } else {
        buildMode = 'fallback';
      }
    }
    if (direct.tests.length === 0) {
      return {
        testsMode: 'none',
        buildMode,
        gatesMode: gatesExactSingle ? 'reuse' : defaultGatesMode,
        toolingMode: resolvedToolingMode,
        reusedRun: null,
        gatesReusedRun: gatesExactSingle ? commits[0].prInfo.runId : null,
        targetedTests: [],
        targetedBuildDirs,
        toolingFiles: resolvedToolingFiles,
        why: `direct module-graph run: 0 Vitest tests, ${targetedBuildDirs.length} build/typecheck pkg(s)`,
      };
    }
    return {
      testsMode: 'targeted',
      buildMode,
      gatesMode: gatesExactSingle ? 'reuse' : defaultGatesMode,
      toolingMode: resolvedToolingMode,
      reusedRun: null,
      gatesReusedRun: gatesExactSingle ? commits[0].prInfo.runId : null,
      targetedTests: direct.tests,
      targetedBuildDirs,
      toolingFiles: resolvedToolingFiles,
      why: `direct module-graph targeted run: ${direct.tests.length} test file(s)${pwOnly ? ' (.pw.mjs only)' : buildMode === 'targeted' ? `, ${targetedBuildDirs.length} build/typecheck pkg(s)` : ''}`,
    };
  }

  return {
    testsMode: 'fallback',
    buildMode: 'fallback',
    gatesMode: gatesExactSingle ? 'reuse' : defaultGatesMode,
    toolingMode: resolvedToolingMode,
    reusedRun: null,
    gatesReusedRun: gatesExactSingle ? commits[0].prInfo.runId : null,
    targetedTests: [],
    targetedBuildDirs: [],
    toolingFiles: resolvedToolingFiles,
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

export async function decideGatesFast({ repo, id, sha, root = ROOT, read = ghGet }) {
  const runs = await mainRuns(repo);
  const self = runs.find((r) => String(r.id) === String(id)) ?? {
    id: Number(id) || Number.MAX_SAFE_INTEGER,
    created_at: new Date().toISOString(),
  };
  const contains = (s) => gitOk(root, 'merge-base', '--is-ancestor', s, sha) !== null;
  const basePick = pickBase({ self, head: sha, runs, contains });
  const baseSha = basePick.sha;
  if (!baseSha) return { gatesMode: 'full', gatesReusedRun: null, why: basePick.why };
  const diffFromBase = blobDiff(root, baseSha, sha);
  if (diffFromBase === null || diffFromBase.some(isMainCiCode)) {
    return { gatesMode: 'full', gatesReusedRun: null, why: diffFromBase === null ? 'unreadable diff' : 'changes main CI code' };
  }
  const metaTouched = diffFromBase.some(isMetaGateInput);
  const defaultGatesMode = metaTouched ? 'full' : 'fast';
  const parents = (gitOk(root, 'rev-list', '--parents', '-n', '1', sha) ?? '').split(' ').slice(1);
  if (parents.length === 1 && parents[0] === baseSha) {
    const prInfo = await inspectCommitPr(repo, sha, read).catch(() => ({ ok: false }));
    if (prInfo.ok && prInfo.gatesOk && prInfo.gatesBase === parents[0]) {
      if (gitOk(root, 'cat-file', '-e', `${prInfo.head}^{commit}`) === null) {
        gitOk(root, 'fetch', '--no-tags', '--quiet', '--depth=2', '--filter=blob:none', 'origin', prInfo.head);
      }
      const tree = gitOk(root, 'rev-parse', `${sha}^{tree}`);
      const mergedTree = gitOk(root, 'merge-tree', '--write-tree', prInfo.gatesBase, prInfo.head)?.split('\n')[0];
      if (tree && mergedTree === tree) {
        return {
          gatesMode: 'reuse',
          gatesReusedRun: prInfo.runId,
          why: `PR #${prInfo.pr.number} run ${prInfo.runId} gates passed exact tree`,
        };
      }
    }
  }
  return {
    gatesMode: defaultGatesMode,
    gatesReusedRun: null,
    why: `gatesMode=${defaultGatesMode} (${diffFromBase.length} file(s) since ${baseSha.slice(0, 7)})`,
  };
}

async function waitForTree(waitPath) {
  if (!waitPath) return;
  while (!existsSync(waitPath)) await new Promise((r) => setTimeout(r, 50));
  const code = Number(readFileSync(waitPath, 'utf8').trim());
  if (code !== 0) throw new Error(`working tree fill failed with exit ${code}`);
}

export async function decideClosure({ repo, id, sha, root = ROOT, read = ghGet, treeWait = process.env.CLOSURE_TREE_WAIT || null }) {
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
      gatesMode: 'full',
      toolingMode: 'full',
      reusedRun: null,
      gatesReusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      toolingFiles: [],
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
      gatesMode: 'full',
      toolingMode: 'full',
      reusedRun: null,
      gatesReusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      toolingFiles: [],
      why: 'could not diff baseSha..sha',
    };
  }

  const needToolingScan = diffFromBase.some(isToolingScopeFile);
  const getToolingTarget = async () => {
    if (!needToolingScan) return { mode: 'skip', files: [] };
    await waitForTree(treeWait);
    return affectedToolingTests(diffFromBase, root);
  };

  const ciTouched = diffFromBase.filter(isMainCiCode);
  if (ciTouched.length > 0) {
    const toolingTarget = await getToolingTarget();
    return {
      baseSha,
      baseWhy: basePick.why,
      testsMode: 'fallback',
      buildMode: 'fallback',
      gatesMode: 'full',
      toolingMode: toolingTarget.mode,
      reusedRun: null,
      gatesReusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      toolingFiles: toolingTarget.files,
      why: `changes main CI code (${ciTouched.slice(0, 3).join(', ')})`,
    };
  }

  const classification = classify(diffFromBase);
  if (commitShas.length > 1 && (diffFromBase.some(isGlobalOrRust) || classification.rust)) {
    const toolingTarget = await getToolingTarget();
    const defaultGatesMode = diffFromBase.some(isMetaGateInput) ? 'full' : 'fast';
    return {
      baseSha,
      baseWhy: basePick.why,
      testsMode: 'fallback',
      buildMode: 'fallback',
      gatesMode: defaultGatesMode,
      toolingMode: toolingTarget.mode,
      reusedRun: null,
      gatesReusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      toolingFiles: toolingTarget.files,
      why: classification.rust ? 'touches Rust' : 'global config or Rust change',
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
          exactTreeMatch: false,
          exactGatesTreeMatch: false,
          prBlobsVerified: false,
        };
      const parent = parents[0];
      const files = blobDiff(root, parent, cSha) ?? [];
      const prInfo = await inspectCommitPr(repo, cSha, read).catch((e) => ({ ok: false, why: e.message.split('\n')[0] }));
      let movedFiles = null;
      let toolingMovedFiles = null;
      let mergedCoveredDelta = null;
      let postMergedMovedFiles = null;
      let mergedBlobsVerified = false;
      let exactTreeMatch = false;
      let exactGatesTreeMatch = false;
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
        if (prInfo.gatesBase && prInfo.gatesBase !== prInfo.testsBase) {
          if (gitOk(root, 'cat-file', '-e', `${prInfo.gatesBase}^{commit}`) === null) {
            gitOk(root, 'fetch', '--no-tags', '--quiet', '--depth=50', '--filter=blob:none', 'origin', prInfo.gatesBase);
          }
          const gBefore = blobDiff(root, prInfo.gatesBase, parent);
          if (gBefore !== null && afterMoved !== null) toolingMovedFiles = [...new Set([...gBefore, ...afterMoved])];
        } else {
          toolingMovedFiles = movedFiles;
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
        if (prInfo.mergedBase && prInfo.mergedBase !== prInfo.testsBase && afterMoved !== null) {
          if (gitOk(root, 'cat-file', '-e', `${prInfo.mergedBase}^{commit}`) === null) {
            gitOk(root, 'fetch', '--no-tags', '--quiet', '--depth=50', '--filter=blob:none', 'origin', prInfo.mergedBase);
          }
          if (gitOk(root, 'merge-base', '--is-ancestor', prInfo.mergedBase, parent) !== null) {
            const mDelta = blobDiff(root, prInfo.testsBase, prInfo.mergedBase);
            const postBefore = blobDiff(root, prInfo.mergedBase, parent);
            if (mDelta !== null && postBefore !== null) {
              mergedCoveredDelta = mDelta;
              postMergedMovedFiles = [...new Set([...postBefore, ...afterMoved])];
              if (gitOk(root, 'cat-file', '-e', `${prInfo.head}^{commit}`) === null) {
                gitOk(root, 'fetch', '--no-tags', '--quiet', '--depth=2', '--filter=blob:none', 'origin', prInfo.head);
              }
              const mTree = gitOk(root, 'merge-tree', '--write-tree', prInfo.mergedBase, prInfo.head)?.split('\n')[0];
              const postSet = new Set(postMergedMovedFiles);
              const unconflicted = files.filter((f) => !postSet.has(f));
              if (mTree && unconflicted.length > 0) {
                mergedBlobsVerified = gitOk(root, 'diff', '--name-only', mTree, cSha, '--', ...unconflicted) === '';
              } else if (mTree && unconflicted.length === 0) {
                mergedBlobsVerified = true;
              }
            }
          }
        }
        if (prInfo.gatesBase === parent) {
          if (gitOk(root, 'cat-file', '-e', `${prInfo.head}^{commit}`) === null) {
            gitOk(root, 'fetch', '--no-tags', '--quiet', '--depth=2', '--filter=blob:none', 'origin', prInfo.head);
          }
          const tree = gitOk(root, 'rev-parse', `${cSha}^{tree}`);
          exactGatesTreeMatch = gitOk(root, 'merge-tree', '--write-tree', prInfo.gatesBase, prInfo.head)?.split('\n')[0] === tree;
        }
      }
      return {
        sha: cSha,
        parent,
        files,
        prInfo,
        movedFiles,
        toolingMovedFiles,
        mergedCoveredDelta,
        postMergedMovedFiles,
        mergedBlobsVerified,
        exactTreeMatch,
        exactGatesTreeMatch,
        prBlobsVerified,
      };
    }),
  );

  const needsGraph =
    !(
      commits.length === 1 &&
      commits[0].parent === baseSha &&
      commits[0].prInfo?.ok &&
      commits[0].prInfo.testsBase === commits[0].parent &&
      commits[0].exactTreeMatch
    ) &&
    !diffFromBase.some(isMainCiCode) &&
    (classification.affected || classification.full) &&
    !classification.rust &&
    !diffFromBase.some(isGlobalOrRust);

  const toolingTarget = await getToolingTarget();
  let ws = null;
  let crossReads = [];
  let graph = null;
  if (needsGraph) {
    await waitForTree(treeWait);
    ws = loadWorkspace(root);
    crossReads = scanFileExactCrossReads(root, ws);
    const allScopeFiles = [...diffFromBase, ...commits.flatMap((c) => [...(c.files ?? []), ...(c.movedFiles ?? [])])];
    const mappedReaders = narrowedReaderFiles(allScopeFiles);
    const extraDirs = [
      ...new Set(
        allScopeFiles
          .flatMap((f) => mappedReaders[posixPath(f)] ?? [])
          .map((rf) => packageDirOf(rf))
          .filter(Boolean),
      ),
    ];
    const scopeDirs = new Set([
      ...affectedPackagesForTask(allScopeFiles, { ws, task: 'test', crossReads, extraDirs }).dirs,
      ...extraDirs,
      ...allScopeFiles.map((f) => packageDirOf(f)).filter(Boolean),
    ]);
    const allTracked = git(root, 'ls-files', 'apps', 'packages', 'services').split('\n').filter(Boolean);
    const scopedFiles = scopeFilesForGraph(allTracked, scopeDirs);
    graph = buildRepoImportGraph({
      files: scopedFiles,
      read: (f) => {
        try {
          return readFileSync(`${root}/${f}`, 'utf8');
        } catch {
          return '';
        }
      },
    });
  }

  const toolingTargetsOf = needToolingScan ? (fs) => affectedToolingTests(fs, root, { maxTargeted: Number.POSITIVE_INFINITY }) : null;
  const verdict = evaluateClosure({
    baseSha,
    commits,
    diffFromBase,
    classification,
    graph,
    ws,
    crossReads,
    toolingTarget,
    toolingTargetsOf,
    mergedCoveredPkgs: mergedCoveredPackages(root),
  });
  return { baseSha, baseWhy: basePick.why, diffFromBase, commits, ...verdict };
}

export function targetedShards(tests) {
  const n = Array.isArray(tests) ? tests.length : 0;
  if (n > 72) return ['1/3', '2/3', '3/3'];
  if (n > 24) return ['1/2', '2/2'];
  return ['1/1'];
}

export function targetedInfra(tests, root = ROOT) {
  const names = [...new Set(tests.map((t) => packageDirOf(t)).filter(Boolean))].map((dir) => {
    try {
      return JSON.parse(readFileSync(`${root}${dir}/package.json`, 'utf8')).name ?? null;
    } catch {
      return null;
    }
  });
  return {
    evm: names.some((n) => n === null || EVM_PACKAGES.has(n)),
    java: names.some((n) => n === null || JAVA_PACKAGES.has(n)),
  };
}

async function main() {
  const mode = process.argv[2] ?? 'all';
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id, GITHUB_SHA: sha, GITHUB_OUTPUT: out } = process.env;
  let answer;
  try {
    answer = mode === 'gates' ? await decideGatesFast({ repo, id, sha }) : await decideClosure({ repo, id, sha });
  } catch (e) {
    answer = {
      baseSha: null,
      testsMode: 'fallback',
      buildMode: 'fallback',
      gatesMode: 'full',
      toolingMode: 'full',
      reusedRun: null,
      gatesReusedRun: null,
      targetedTests: [],
      targetedBuildDirs: [],
      toolingFiles: [],
      why: `closure-reuse could not read GitHub (${String(e.message).split('\n')[0]})`,
    };
  }
  console.log(
    `closure-reuse (${mode}): tests=${answer.testsMode} build=${answer.buildMode} gates=${answer.gatesMode} tooling=${answer.toolingMode} (${answer.why})`,
  );
  if (answer.targetedTests?.length)
    console.log(`  targeted tests (${answer.targetedTests.length}): ${answer.targetedTests.slice(0, 10).join(' ')}`);
  if (answer.toolingFiles?.length)
    console.log(`  targeted tooling (${answer.toolingFiles.length}): ${answer.toolingFiles.slice(0, 10).join(' ')}`);
  if (out) {
    if (mode === 'gates') {
      appendFileSync(out, `run=${answer.gatesReusedRun ?? ''}\ngates_mode=${answer.gatesMode}\n`);
    } else {
      const infra = targetedInfra(answer.targetedTests ?? []);
      const bare =
        (answer.targetedTests ?? []).length > 0 &&
        (answer.targetedTests ?? []).every((f) => f.startsWith('apps/customer/') || f.startsWith('packages/ui/'));
      const shards = targetedShards(answer.targetedTests ?? []);
      appendFileSync(
        out,
        [
          `base_sha=${answer.baseSha ?? ''}`,
          `reused=${answer.reusedRun ?? ''}`,
          `tests_mode=${answer.testsMode}`,
          `build_mode=${answer.buildMode}`,
          `gates_mode=${answer.gatesMode}`,
          `gates_reused=${answer.gatesReusedRun ?? ''}`,
          `tooling_mode=${answer.toolingMode}`,
          `tooling_files=${JSON.stringify(answer.toolingFiles ?? [])}`,
          `targeted_tests=${JSON.stringify(answer.targetedTests ?? [])}`,
          `targeted_build_dirs=${JSON.stringify(answer.targetedBuildDirs ?? [])}`,
          `targeted_shards=${JSON.stringify(shards)}`,
          `targeted_split=${shards.length > 1 ? 'true' : 'false'}`,
          `targeted_bare=${bare ? 'true' : 'false'}`,
          `targeted_evm=${infra.evm ? 'true' : 'false'}`,
          `targeted_java=${infra.java ? 'true' : 'false'}`,
        ].join('\n') + '\n',
      );
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
