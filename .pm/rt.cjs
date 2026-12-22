// Temporary: records which way each decision went, per test file, and turns one decision when told to.
const fs = require('node:fs');
if (!globalThis.__pm) {
  const HITS = process.env.PM_HITS,
    SW = process.env.PM_SWITCH;
  let act = -1,
    way = '';
  if (SW)
    try {
      const [a, w] = fs.readFileSync(SW, 'utf8').split(' ');
      act = Number(a);
      way = w;
    } catch {}
  let seen = new Set(),
    buf = [],
    file = null,
    queued = false;
  const out = HITS ? `${HITS}/${process.pid}-${Math.random().toString(36).slice(2)}.txt` : null;
  const qm = queueMicrotask;
  const flush = () => {
    queued = false;
    if (!buf.length) return;
    const p = globalThis.__vitest_worker__?.filepath ?? '-';
    const t = buf;
    buf = [];
    try {
      fs.appendFileSync(out, p + '\t' + t.join(',') + '\n');
    } catch {}
  };
  const note = (k) => {
    if (!out) return;
    const p = globalThis.__vitest_worker__?.filepath;
    if (p !== file) {
      flush();
      file = p;
      seen = new Set();
    }
    if (seen.has(k)) return;
    seen.add(k);
    buf.push(k);
    if (!queued) {
      queued = true;
      qm(flush);
    }
  };
  // b: a yes/no decision
  globalThis.__pm = (i, v) => {
    note(i * 2 + (v ? 1 : 0));
    return i === act ? way === 'T' : v;
  };
  // a: the left of &&   o: the left of ||
  globalThis.__pma = (i, v) => {
    note(i * 2 + (v ? 1 : 0));
    return i === act ? (way === 'T' ? v || true : false) : v;
  };
  globalThis.__pmo = (i, v) => {
    note(i * 2 + (v ? 1 : 0));
    return i === act ? (way === 'T' ? v || true : undefined) : v;
  };
  // h: a function that runs   c: a check that throws, left out when told to
  globalThis.__pmh = (i) => {
    note(i * 2 + 1);
  };
  globalThis.__pmc = (i) => {
    note(i * 2 + 1);
    return i === act;
  };
}
