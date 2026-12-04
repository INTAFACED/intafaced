/**
 * A vitest reporter for a merged fix's run on the fix itself (tooling/ci/bug-test-base.mjs --on-fix, #4322): one JSON
 * row per test case, written to the file BUG_TEST_ON_FIX_REPORT names when the run ends. Vitest's JSON report says
 * `passed` for a `.fails` case whose assertion failed, and for a case that passed only on a retry; this says which.
 *
 *   BUG_TEST_ON_FIX_REPORT=<out> vitest run --reporter=./tooling/ci/bug-test-base-vitest-reporter.mjs <file>
 */
import { writeFileSync } from 'node:fs';

function* casesOf(children) {
  for (const child of children ?? []) {
    if (child.type === 'test') yield child;
    else if (child.type === 'suite') yield* casesOf(child.children);
  }
}

export default class BugTestOnFixReporter {
  onTestRunEnd(modules) {
    const rows = [];
    for (const mod of modules ?? [])
      for (const t of casesOf(mod.children)) {
        const titles = [];
        for (let p = t.parent; p && p.type === 'suite'; p = p.parent) titles.unshift(p.name);
        const result = t.result?.() ?? {};
        const diagnostic = t.diagnostic?.() ?? {};
        rows.push({
          file: mod.moduleId,
          titles: [...titles, t.name],
          name: t.fullName,
          state: result.state ?? null,
          errors: (result.errors ?? []).length,
          fails: Boolean(t.options?.fails),
          retries: diagnostic.retryCount ?? null,
          repeats: diagnostic.repeatCount ?? null,
        });
      }
    writeFileSync(process.env.BUG_TEST_ON_FIX_REPORT, JSON.stringify(rows));
  }
}
