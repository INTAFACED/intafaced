import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BASELINE_PATH, SERIAL_FILE, passedTitles, stepKey, unbuiltSteps } from './journey-fail-fast.mjs';

const JOURNEY_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps', 'customer', 'tests', 'real-app');
const JOURNEY_ID = /\bJ-[a-z0-9]+(?:-[a-z0-9]+)*-\d+\b/gi;
const JOURNEY_PATH = /^apps\/customer\/tests\/real-app\/(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/;
const SHA = /^[0-9a-f]{40}$/;
// External: Playwright splits a test-list line on `›`, or on `>` when the line has none; a title holding either is never listed.
const DELIMITER = '›';

function reportTests(report) {
  const out = [];
  const walk = (suite, file, titles) => {
    for (const spec of suite?.specs ?? []) {
      const tests = spec.tests ?? [];
      const passed = tests.length > 0 && tests.every((t) => t.status === 'expected' || t.status === 'flaky');
      const failed = tests.some((t) => t.status === 'unexpected');
      out.push({ file: spec.file ?? file, titles: [...titles, spec.title], title: spec.title, line: spec.line, failed, passed });
    }
    for (const child of suite?.suites ?? []) walk(child, file, [...titles, child.title]);
  };
  for (const s of report?.suites ?? []) walk(s, s.file, []);
  return out;
}

export function parseLog(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    if (line.startsWith('@')) {
      const [sha, ...subject] = line.slice(1).split('\t');
      out.push({ sha, subject: subject.join('\t'), files: [] });
    } else if (line.trim() && out.length) out.at(-1).files.push(line.trim());
  }
  return out;
}

export function journeysOf(commit) {
  const out = new Set();
  for (const m of String(commit?.subject ?? '').matchAll(JOURNEY_ID)) out.add(`J-${m[0].slice(2).toLowerCase()}`);
  for (const f of commit?.files ?? []) {
    const m = JOURNEY_PATH.exec(f);
    if (m) out.add(m[1]);
  }
  return out;
}

const journeyOf = (key) => String(key).split('#')[0];
const idOf = (t) => [t.file, ...t.titles].join('\u0000');

export function planLeaveOut({ baseline, runs = [], log = [], history = null, isSerial }) {
  if (!runs.length || !log.length || !history) return [];
  const everPassed = new Set(Object.values(history?.runs ?? {}).flatMap((r) => (Array.isArray(r?.passed) ? r.passed : [])));
  const unbuilt = unbuiltSteps(baseline);
  const at = new Map(log.map((c, i) => [c.sha, i]));
  const since = [new Set()];
  for (let i = 0; i < log.length; i++) since.push(new Set([...since[i], ...journeysOf(log[i])]));
  const passed = new Set();
  for (const r of runs) for (const t of passedTitles(r.report)) passed.add(t);
  const tests = new Map();
  for (const r of runs) {
    const pos = SHA.test(String(r.sha)) && at.has(r.sha) ? at.get(r.sha) : null;
    for (const t of reportTests(r.report)) {
      const seen = tests.get(idOf(t)) ?? { ...t, failedAt: null, order: tests.size };
      if (t.failed && pos !== null && (seen.failedAt === null || pos < seen.failedAt)) seen.failedAt = pos;
      if (t.failed && pos === null) seen.unknown = true;
      tests.set(idOf(t), seen);
    }
  }
  const serial = new Map();
  const serialFile = (f) => (serial.has(f) ? serial.get(f) : serial.set(f, Boolean(isSerial(f))).get(f));
  const can = (t) => {
    const key = stepKey(t.title);
    return (
      key !== null &&
      unbuilt.has(key) &&
      !everPassed.has(key) &&
      !passed.has(t.title) &&
      t.failedAt !== null &&
      !since[t.failedAt].has(journeyOf(key)) &&
      ![t.file, ...t.titles].some((x) => String(x).includes(DELIMITER) || String(x).includes('>')) &&
      !serialFile(t.file)
    );
  };
  const all = [...tests.values()].sort((a, b) => a.order - b.order);
  const byKey = new Map();
  for (const t of all) {
    const key = stepKey(t.title);
    if (key !== null) byKey.set(key, [...(byKey.get(key) ?? []), t]);
  }
  const keys = new Set([...byKey].filter(([, ts]) => ts.every(can)).map(([k]) => k));
  const byFile = new Map();
  for (const t of all) byFile.set(t.file, [...(byFile.get(t.file) ?? []), t]);
  for (const ts of byFile.values()) if (ts.every((t) => keys.has(stepKey(t.title)))) keys.delete(stepKey(ts[0].title));
  for (const ts of byFile.values()) {
    const lined = ts.every((t) => Number.isFinite(t.line));
    const ordered = [...ts].sort((a, b) => (lined ? a.line - b.line : 0) || a.order - b.order);
    for (let changed = true; changed;) {
      changed = false;
      let keptAfter = false;
      for (const t of [...ordered].reverse()) {
        const key = stepKey(t.title);
        if (!keys.has(key)) keptAfter = true;
        else if (keptAfter) {
          keys.delete(key);
          changed = true;
        }
      }
    }
  }
  return all.filter((t) => keys.has(stepKey(t.title))).map((t) => ({ file: t.file, titles: t.titles, key: stepKey(t.title) }));
}

export const testListText = (plan) => (plan ?? []).map((t) => [t.file, ...t.titles].join(` ${DELIMITER} `)).join('\n');

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const runs = [];
  let log = [];
  let history = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--log' && fs.existsSync(args[i + 1])) log = parseLog(fs.readFileSync(args[++i], 'utf8'));
    else if (args[i] === '--history' && fs.existsSync(args[i + 1]))
      try {
        history = JSON.parse(fs.readFileSync(args[++i], 'utf8'));
        if (!history?.runs || typeof history.runs !== 'object') history = null;
      } catch (e) {
        console.error(`no pass history: ${e.message}`);
      }
    else if (args[i] === '--run') {
      const [file, sha] = [args[++i], args[++i]];
      try {
        runs.push({ report: JSON.parse(fs.readFileSync(file, 'utf8')), sha });
      } catch (e) {
        console.error(`skipping ${file}: ${e.message}`);
      }
    }
  }
  const plan = planLeaveOut({
    baseline: JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')),
    runs,
    log,
    history,
    isSerial: (f) => {
      try {
        return SERIAL_FILE.test(fs.readFileSync(path.join(JOURNEY_DIR, f), 'utf8'));
      } catch {
        return true;
      }
    },
  });
  console.error(
    `${plan.length} tests of ${new Set(plan.map((t) => t.key)).size} unbuilt steps are left out (${runs.length} runs read, ${log.length} commits of history, ${history ? Object.keys(history.runs).length : 'no'} runs of pass history)`,
  );
  console.log(testListText(plan));
}
