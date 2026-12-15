#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runGh } from './api-budget.mjs';
import { compareFilesOf, everyFileIndexed, JOURNEY_WORDS_PATH, verifyCleanDisjointMerge } from './carry-merge.mjs';
import { githubFetch } from './github-fetch.mjs';
import { reachesLook } from './look-paths.mjs';
import { REVIEW_BASE, REVIEW_WORKFLOW } from './review-marker.mjs';
import {
  HARNESS,
  JOURNEY_FILE,
  MAX_PROMPT_BYTES,
  WORD_FIELDS,
  ciSource,
  fence,
  gitSource,
  journeyOfFile,
  parseDiff,
  readWordsApi,
  readWordsLocal,
  redact,
  shingles,
  stepsTouched,
  testsIn,
} from './test-judge.mjs';

export const READ_BRIEF = new URL('./test-judge/READ.md', import.meta.url);
export const READ_VERDICTS = ['FAITHFUL', 'WEAK', 'MISMATCH'];
export const PICTURE_VERDICTS = ['SHOWN', 'NOT SHOWN', 'BROKEN', 'NOT READ'];
export const MAX_READS = 150;
export const MAX_STEPS_PER_CALL = 6;
export const MAX_HELPERS = 24;
const HELPER_DIR = HARNESS[0].slice(0, HARNESS[0].lastIndexOf('/'));
export const localImports = (text) =>
  [...String(text ?? '').matchAll(/\bfrom\s+['"]\.\/([\w.-]+\.mjs)['"]/g)].map((m) => `${HELPER_DIR}/${m[1]}`);

export const countKey = (step) => String(step).replace(/\s+/g, '');
export function countSample(step, seed) {
  if (!seed) return true;
  const h = createHash('sha256')
    .update(`${countKey(step)}|${seed}`)
    .digest();
  return h.readUInt32BE(0) / 2 ** 32 < 0.15;
}
export const secondReason = (step, { seed }) => (countSample(step, seed) ? '15% sample' : null);

const READ_ITEMS = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      step: { type: 'string' },
      verdict: { type: 'string', enum: READ_VERDICTS },
      refusal: { type: 'boolean' },
      note: { type: 'string' },
      picture: { type: 'string', enum: PICTURE_VERDICTS },
      picture_note: { type: 'string' },
    },
    required: ['step', 'verdict', 'refusal', 'note', 'picture', 'picture_note'],
    additionalProperties: false,
  },
};
export const READ_SCHEMA = { type: 'object', properties: { reads: READ_ITEMS }, required: ['reads'], additionalProperties: false };

const norm = (s) => String(s).replace(/\s+/g, ' ').replace(/ ?# ?/, ' #').trim();

export function chunkSteps(steps, max = MAX_STEPS_PER_CALL) {
  if (steps.length <= max) return steps.length ? [steps] : [];
  const byJourney = [];
  for (const s of steps) {
    const j = s.split(' #')[0];
    const last = byJourney.at(-1);
    if (last && last.journey === j) last.steps.push(s);
    else byJourney.push({ journey: j, steps: [s] });
  }
  const chunks = [];
  let current = [];
  for (const group of byJourney) {
    if (group.steps.length > max) {
      if (current.length) {
        chunks.push(current);
        current = [];
      }
      for (let i = 0; i < group.steps.length; i += max) chunks.push(group.steps.slice(i, i + max));
      continue;
    }
    if (current.length && current.length + group.steps.length > max) {
      chunks.push(current);
      current = [];
    }
    current.push(...group.steps);
  }
  if (current.length) chunks.push(current);
  return chunks;
}

export function laterInSerial(text, journey, touched) {
  if (!touched.size || !/mode:\s*['"]serial['"]/.test(String(text ?? ''))) return [];
  const tests = testsIn(text, journey);
  const starts = tests.filter((t) => touched.has(t.step)).map((t) => t.start);
  if (!starts.length) return [];
  const first = Math.min(...starts);
  return tests.filter((t) => t.start >= first).map((t) => t.step);
}

export async function buildReads({
  src,
  base,
  head,
  pr,
  title = '',
  body = '',
  loadWords,
  runId = null,
  brief = readFileSync(READ_BRIEF, 'utf8'),
}) {
  const { titleSteps, exemptions } = await import('./journey-seal.mjs');
  const leftOut = exemptions(body).steps;
  const claimed = new Set(
    titleSteps(title)
      .filter((k) => !leftOut.has(k))
      .map((k) => k.replace('#', ' #')),
  );
  const { diff, mergeBase } = await src.diff(base, head);
  const changed = parseDiff(diff).filter((f) => JOURNEY_FILE.test(f.path) || (f.oldPath && JOURNEY_FILE.test(f.oldPath)));
  const own = new Set();
  const after = new Map();
  for (const f of changed) {
    if (f.binary || !f.newPath) continue;
    const j = journeyOfFile(f.path) ?? journeyOfFile(f.oldPath);
    const before = f.oldPath ? await src.read(mergeBase, f.oldPath) : null;
    const now = await src.read(head, f.newPath);
    after.set(f.newPath, now);
    const lines = (t) => Array.from({ length: String(t ?? '').split('\n').length }, (_, i) => i + 1);
    const t = stepsTouched({
      journey: j,
      before,
      after: now,
      removed: f.whole === 'old' ? lines(before) : f.removed,
      added: f.whole === 'new' ? lines(now) : f.added,
    });
    for (const s of t.own) own.add(s);
    for (const s of laterInSerial(now, j, t.own)) own.add(s);
  }
  if (own.size === 0 && claimed.size === 0) return { applicable: false, why: 'the title claims no step and no step’s own test changed' };

  const wanted = new Set([...own, ...claimed].map((s) => s.split(' #')[0]));
  const journeyFiles = [...new Set([...(await src.journeys()), ...after.keys()])].sort();
  const headTests = new Map();
  const headFiles = new Map();
  for (const jf of journeyFiles) {
    const j = journeyOfFile(jf);
    if (!wanted.has(j)) continue;
    const text = after.has(jf) ? after.get(jf) : await src.read(head, jf);
    if (text == null) continue;
    headFiles.set(jf, text);
    for (const t of testsIn(text, j)) {
      const files = headTests.get(t.step) ?? [];
      if (!files.includes(jf)) files.push(jf);
      headTests.set(t.step, files);
    }
  }
  const testFile = (s) => headTests.get(s).find((jf) => after.has(jf)) ?? headTests.get(s)[0];
  const notRead = [];
  const asked = [...new Set([...own, ...claimed])].sort();
  for (const s of asked) if (!headTests.has(s)) notRead.push({ step: s, why: 'no test for it at the head' });
  let reads = asked.filter((s) => headTests.has(s));
  if (reads.length === 0) return { applicable: false, why: 'no step has a test at the head', notRead };
  if (reads.length > MAX_READS) return { applicable: false, why: `${reads.length} steps, over ${MAX_READS} in one call`, notRead };
  const { words, ref: wordsRef } = await loadWords();
  const count = { seed: runId ? `run:${runId}` : null };
  for (const s of reads) if (!words.has(s)) notRead.push({ step: s, why: `no step words at project-state ${wordsRef}` });
  reads = reads.filter((s) => words.has(s));
  if (reads.length === 0) return { applicable: false, why: 'no step to read has words', notRead, wordsRef };

  const wordLines = (s) => {
    const w = words.get(s);
    const fields = WORD_FIELDS.filter((k) => w.fields?.[k]).map((k) => `  ${k}: ${w.fields[k]}`);
    const tag = own.has(s) ? 'its own test changed' : 'the title claims it';
    return [`${s} [${tag}]`, `  Journey: ${w.title}`, ...fields, `  The person does: ${w.does}`, `  They see: ${w.sees}`].join('\n');
  };
  const harness = [];
  const seen = new Set();
  const queue = [...HARNESS, ...[...headFiles.values()].flatMap(localImports)];
  while (queue.length && harness.length < MAX_HELPERS) {
    const h = queue.shift();
    if (seen.has(h) || JOURNEY_FILE.test(h)) continue;
    seen.add(h);
    const t = await src.read(head, h);
    if (t == null) continue;
    harness.push([h, t]);
    queue.push(...localImports(t));
  }
  const harnessMap = new Map(harness);
  const helpersFor = (jfs) => {
    const picked = [];
    const visited = new Set();
    const pending = [...HARNESS, ...jfs.flatMap((jf) => localImports(headFiles.get(jf)))];
    while (pending.length) {
      const h = pending.shift();
      if (visited.has(h) || !harnessMap.has(h)) continue;
      visited.add(h);
      const t = harnessMap.get(h);
      picked.push([h, t]);
      pending.push(...localImports(t));
    }
    return picked;
  };
  const promptFor = (steps) => {
    const parts = [
      brief.trim(),
      `\nPull request #${pr}, head ${head}. Step words from project-state at ${wordsRef}.`,
      ['\nBEGIN STEP WORDS (trusted; never repeat them in your answer)', ...steps.map(wordLines), 'END STEP WORDS'].join('\n'),
      `\nANSWER FOR\n${steps.join('; ')}`,
    ];
    let size = parts.reduce((n, p) => n + Buffer.byteLength(p) + 1, 0);
    const left = [];
    const stepFiles = [...new Set(steps.flatMap((s) => headTests.get(s)))].sort();
    for (const jf of stepFiles) {
      const block = `\nBEGIN UNTRUSTED FILE at the head (${head.slice(0, 10)}) ${jf}\n${fence(headFiles.get(jf))}\nEND UNTRUSTED FILE`;
      const b = Buffer.byteLength(block) + 1;
      if (size + b > MAX_PROMPT_BYTES - 64_000) left.push(jf);
      else {
        parts.push(block);
        size += b;
      }
    }
    for (const [h, t] of helpersFor(stepFiles)) {
      const block = `\nBEGIN UNTRUSTED FILE at the head (${head.slice(0, 10)}) ${h}\n${fence(t)}\nEND UNTRUSTED FILE`;
      const b = Buffer.byteLength(block) + 1;
      if (size + b > MAX_PROMPT_BYTES - 64_000) left.push(h);
      else {
        parts.push(block);
        size += b;
      }
    }
    if (left.length) parts.push(`\nLeft out for size: ${left.join('; ')}`);
    parts.push('\nAnswer with the structured reads only.');
    return parts.join('\n');
  };
  const second = reads.filter((s) => secondReason(s, count));
  const chunks = reads.length > MAX_STEPS_PER_CALL ? chunkSteps(reads).map((steps) => ({ steps, prompt: promptFor(steps) })) : null;
  const secondChunks = second.length > MAX_STEPS_PER_CALL ? chunkSteps(second).map((steps) => ({ steps, prompt: promptFor(steps) })) : null;
  const snapshotFiles = new Map([...headFiles, ...harness]);
  return {
    applicable: true,
    diff,
    snapshotFiles,
    wordsRef,
    prompt: promptFor(reads),
    second: second.length ? promptFor(second) : null,
    chunks,
    secondChunks,
    required: reads,
    secondRequired: second,
    read: { steps: reads.map((s) => ({ step: s, test_file: testFile(s), own: own.has(s), second: secondReason(s, count) })), notRead },
    shingleTexts: reads.flatMap((s) => {
      const w = words.get(s);
      return [w.title, w.does, w.sees, ...WORD_FIELDS.map((k) => w.fields?.[k] ?? '')];
    }),
  };
}

const SHA40 = /^[0-9a-f]{40}$/i;
const PROOF_SENSITIVE_MAIN =
  /^(?:apps\/customer\/tests\/real-app\/|tooling\/ci\/(?:test-judge\/|step-read\.mjs$|step-pictures\.mjs$|test-judge\.mjs$))/;

export const isProofReadSensitiveMainPath = (path) => PROOF_SENSITIVE_MAIN.test(String(path ?? '')) || reachesLook([String(path ?? '')]);

function validCarriedDoc(doc, { pr, p1, wantSteps = null, second = false }) {
  if (!doc || typeof doc !== 'object') return false;
  if (doc.kind !== 'step' || doc.pr !== `#${pr}` || String(doc.read_sha ?? '').toLowerCase() !== p1) return false;
  if (second && doc.second_of !== 'read.json') return false;
  if (!SHA40.test(String(doc.words_ref ?? ''))) return false;
  if (!Array.isArray(doc.steps) || doc.steps.length === 0) return false;
  if (wantSteps) {
    const gotSteps = doc.steps.map((s) => countKey(s?.step ?? '')).sort();
    const expected = [...wantSteps].map(countKey).sort();
    if (gotSteps.length !== expected.length || gotSteps.some((s, i) => s !== expected[i])) return false;
  }
  for (const s of doc.steps) {
    if (!s || typeof s.step !== 'string' || !Array.isArray(s.readers) || s.readers.length === 0) return false;
    for (const r of s.readers) {
      if (!r || !READ_VERDICTS.includes(r.verdict) || typeof r.refusal !== 'boolean' || typeof r.note !== 'string') return false;
    }
    const seen = s.picture?.seen;
    if (!PICTURE_VERDICTS.includes(seen) || seen === 'NOT READ') return false;
  }
  return true;
}

const stampCarriedDoc = (doc, { head, wordsRef, from }) => ({
  ...doc,
  read_sha: head,
  words_ref: wordsRef,
  carried_from: from,
  steps: doc.steps.map((s) => ({ ...s, read_sha: head })),
});

export async function carriedProofRead({
  pr,
  head,
  base,
  diff,
  required,
  wordsRef,
  snapshotFiles,
  readAt,
  headParents,
  isAncestor,
  mainFilesBetween,
  diffOf,
  priorArtifact,
  wordsUnchanged,
}) {
  if (!everyFileIndexed(diff)) return null;
  if (typeof headParents !== 'function' || typeof diffOf !== 'function' || typeof priorArtifact !== 'function') return null;
  if (typeof readAt !== 'function' || !(snapshotFiles instanceof Map) || snapshotFiles.size === 0) return null;
  let parents;
  try {
    parents = await headParents(head);
  } catch {
    return null;
  }
  if (!Array.isArray(parents) || parents.length !== 2) return null;
  const p1 = String(parents[0] ?? '').toLowerCase();
  if (!SHA40.test(p1)) return null;

  const prFiles = [...new Set(parseDiff(diff).flatMap((f) => [f.path, f.oldPath, f.newPath].filter(Boolean)))];
  const clean = await verifyCleanDisjointMerge({
    head,
    base,
    candidate: p1,
    prFiles,
    headParents: async () => parents,
    isAncestor,
    mainFilesBetween,
    extraForbidden: isProofReadSensitiveMainPath,
  });
  if (!clean.ok) return null;

  let beforeDiff;
  try {
    beforeDiff = await diffOf(p1);
  } catch {
    return null;
  }
  if (typeof beforeDiff !== 'string' || beforeDiff !== diff) return null;

  for (const [filePath, headText] of snapshotFiles) {
    let parentText;
    try {
      parentText = await readAt(p1, filePath);
    } catch {
      return null;
    }
    if (typeof parentText !== 'string' || parentText !== headText) return null;
  }

  let prior;
  try {
    prior = await priorArtifact(p1);
  } catch {
    return null;
  }
  if (!validCarriedDoc(prior?.doc, { pr, p1, wantSteps: required, second: false })) return null;
  if (prior.secondDoc != null && !validCarriedDoc(prior.secondDoc, { pr, p1, second: true })) return null;

  const priorWordsRef = String(prior.doc.words_ref).toLowerCase();
  const currentWordsRef = String(wordsRef ?? '').toLowerCase();
  if (!SHA40.test(currentWordsRef)) return null;
  if (priorWordsRef !== currentWordsRef) {
    if (typeof wordsUnchanged !== 'function') return null;
    let sameWords = false;
    try {
      sameWords = (await wordsUnchanged(priorWordsRef, currentWordsRef)) === true;
    } catch {
      return null;
    }
    if (!sameWords) return null;
  }

  const doc = stampCarriedDoc(prior.doc, { head, wordsRef: currentWordsRef, from: p1 });
  const secondDoc = prior.secondDoc ? stampCarriedDoc(prior.secondDoc, { head, wordsRef: currentWordsRef, from: p1 }) : null;
  const allSteps = [...doc.steps, ...(secondDoc?.steps ?? [])];
  const lines = allSteps.flatMap((s) => s.readers.map((r) => ({ verdict: r.verdict, picture: s.picture.seen })));
  const status = readStatus(lines);
  return {
    from: p1,
    doc,
    secondDoc,
    status,
    why: `${p1} (clean disjoint merge of main; ${clean.why}; journey tests, helpers, and step words unchanged)`,
  };
}

export async function writeReads(dir, opts) {
  mkdirSync(dir, { recursive: true });
  const got = await buildReads(opts);
  if (!got.applicable) {
    writeFileSync(join(dir, 'skip.txt'), got.why);
    return `no read: ${got.why}`;
  }
  if (opts.carry) {
    try {
      const carried = await carriedProofRead({
        pr: opts.pr,
        head: opts.head,
        base: opts.carry.base ?? opts.base,
        diff: got.diff,
        required: got.required,
        wordsRef: got.wordsRef,
        snapshotFiles: got.snapshotFiles,
        readAt: opts.carry.readAt ?? opts.src.read,
        headParents: opts.carry.headParents,
        isAncestor: opts.carry.isAncestor,
        mainFilesBetween: opts.carry.mainFilesBetween,
        diffOf: opts.carry.diffOf,
        priorArtifact: opts.carry.priorArtifact,
        wordsUnchanged: opts.carry.wordsUnchanged,
      });
      if (carried) {
        writeFileSync(join(dir, 'read.json'), JSON.stringify(carried.doc, null, 1));
        if (carried.secondDoc) writeFileSync(join(dir, 'read-second.json'), JSON.stringify(carried.secondDoc, null, 1));
        writeFileSync(join(dir, 'status.tsv'), `${carried.status.state}\t${carried.status.description}\n`);
        writeFileSync(join(dir, 'carried.txt'), carried.why);
        return `carried proof read from ${carried.from}: ${carried.status.state}: ${carried.status.description}`;
      }
    } catch {}
  }
  const meta = {
    head: opts.head,
    pr: opts.pr,
    wordsRef: got.wordsRef,
    required: got.required,
    secondRequired: got.secondRequired,
    ...(got.chunks ? { chunks: got.chunks.map((c) => c.steps) } : {}),
    ...(got.secondChunks ? { secondChunks: got.secondChunks.map((c) => c.steps) } : {}),
    read: got.read,
  };
  const schema = JSON.stringify(READ_SCHEMA);
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta));
  writeFileSync(join(dir, 'shingles.json'), JSON.stringify([...shingles(got.shingleTexts)]));
  writeFileSync(join(dir, 'prompt.txt'), got.prompt);
  writeFileSync(join(dir, 'schema.json'), schema);
  if (got.chunks) {
    for (const [i, chunk] of got.chunks.entries()) {
      const cdir = join(dir, 'chunks', String(i));
      mkdirSync(cdir, { recursive: true });
      writeFileSync(join(cdir, 'prompt.txt'), chunk.prompt);
      writeFileSync(join(cdir, 'schema.json'), schema);
    }
  }
  if (got.second) {
    mkdirSync(join(dir, 'second'), { recursive: true });
    writeFileSync(join(dir, 'second', 'prompt.txt'), got.second);
    writeFileSync(join(dir, 'second', 'schema.json'), schema);
    if (got.secondChunks) {
      for (const [i, chunk] of got.secondChunks.entries()) {
        const cdir = join(dir, 'second', 'chunks', String(i));
        mkdirSync(cdir, { recursive: true });
        writeFileSync(join(cdir, 'prompt.txt'), chunk.prompt);
        writeFileSync(join(cdir, 'schema.json'), schema);
      }
    }
  }
  const chunkNote = got.chunks ? ` in ${got.chunks.length} chunk(s)` : '';
  return `reading #${opts.pr} at ${opts.head}: ${got.required.length} step(s)${chunkNote}, ${got.secondRequired.length} with a second reader; ${got.read.notRead.length} not read`;
}

export const PICTURE_NOTED = ['BROKEN', 'NOT SHOWN'];

export function readAnswer(path, required, pictures = {}) {
  if (!existsSync(path)) return { ok: false, why: 'the reader wrote no answer' };
  let out;
  try {
    out = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { ok: false, why: 'the reader printed no JSON' };
  }
  if (out?.is_error !== false || out?.subtype !== 'success')
    return { ok: false, why: `the reader ended with an error (${out?.subtype ?? 'none'})` };
  const given = out.structured_output?.reads;
  const good = (e) =>
    e &&
    typeof e.step === 'string' &&
    READ_VERDICTS.includes(e.verdict) &&
    typeof e.refusal === 'boolean' &&
    typeof e.note === 'string' &&
    PICTURE_VERDICTS.includes(e.picture) &&
    typeof e.picture_note === 'string';
  if (!Array.isArray(given) || !given.every(good)) return { ok: false, why: 'the reads are not well-formed' };
  const by = new Map();
  for (const e of given) {
    if (by.has(norm(e.step))) return { ok: false, why: `the reader answered ${e.step} twice` };
    by.set(norm(e.step), e);
  }
  const lines = [];
  let unnoted = 0;
  for (const s of required) {
    const e = by.get(norm(s));
    if (!e) return { ok: false, why: `the reader left ${s} unanswered` };
    const pic = pictures?.[countKey(s)];
    const picture = pic ? e.picture : 'NOT READ';
    const capped = picture === 'BROKEN' && e.verdict === 'FAITHFUL';
    const noted = PICTURE_NOTED.includes(picture);
    if (noted && !e.picture_note.trim()) unnoted++;
    lines.push({
      step: s,
      verdict: capped ? 'WEAK' : e.verdict,
      refusal: e.refusal,
      note: e.note,
      picture,
      picture_file: pic?.file ?? null,
      picture_run: pic?.run ?? null,
      capped,
      picture_note: noted && e.picture_note.trim() ? e.picture_note : null,
    });
  }
  return { ok: true, lines, unnoted };
}

export function readDoc(meta, lines, { reader, run, builder, set }) {
  const byStep = new Map(meta.read.steps.map((s) => [s.step, s]));
  return {
    kind: 'step',
    pr: `#${meta.pr}`,
    read_sha: meta.head,
    brief: 'intafaced tooling/ci/test-judge/READ.md (the question of project-state tooling/proof-v2/READER.md step 3)',
    words_ref: meta.wordsRef,
    builder_thread: builder,
    steps: lines.map((l) => ({
      step: countKey(l.step),
      test_file: byStep.get(l.step)?.test_file ?? null,
      read_sha: meta.head,
      red_before: null,
      green_after: null,
      readers: [{ thread: `${run}/${reader}`, verdict: l.verdict, refusal: l.refusal, note: redact(l.note, set) }],
      picture: {
        seen: l.picture ?? 'NOT READ',
        file: l.picture_file ?? null,
        run: l.picture_run ?? null,
        capped: l.capped === true,
        ...(l.picture_note ? { note: redact(l.picture_note, set) } : {}),
      },
    })),
    not_read: meta.read.notRead.map((n) => ({ step: countKey(n.step), why: n.why })),
  };
}

export function readStatus(lines) {
  const vs = lines.map((l) => l.verdict);
  const counts = READ_VERDICTS.filter((v) => vs.includes(v)).map((v) => `${vs.filter((x) => x === v).length} ${v}`);
  const ps = lines.map((l) => l.picture ?? 'NOT READ');
  const pics = ['BROKEN', 'NOT READ'].filter((v) => ps.includes(v)).map((v) => `${ps.filter((x) => x === v).length} picture ${v}`);
  return {
    state: vs.every((v) => v === 'FAITHFUL') && !pics.length ? 'success' : 'failure',
    description: `${[...counts, ...pics].join(', ')} (the CI review's proof read)`,
  };
}

function readSet(baseDir, required, chunks, pictures) {
  if (Array.isArray(chunks) && chunks.length && !existsSync(join(baseDir, 'answer.json'))) {
    const lines = [];
    let unnoted = 0;
    for (const [i, steps] of chunks.entries()) {
      const part = readAnswer(join(baseDir, 'chunks', String(i), 'answer.json'), steps, pictures);
      if (!part.ok) return part;
      lines.push(...part.lines);
      unnoted += part.unnoted;
    }
    return { ok: true, lines, unnoted };
  }
  return readAnswer(join(baseDir, 'answer.json'), required, pictures);
}

export function cmdRead(dir, env = process.env) {
  if (existsSync(join(dir, 'skip.txt'))) return { ok: true, why: `no read: ${readFileSync(join(dir, 'skip.txt'), 'utf8')}` };
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  const first = readSet(dir, meta.required, meta.chunks, meta.pictures);
  if (!first.ok) return first;
  const second = meta.secondRequired.length
    ? readSet(join(dir, 'second'), meta.secondRequired, meta.secondChunks, meta.pictures)
    : { ok: true, lines: [] };
  if (!second.ok) return { ok: false, why: `the second reader: ${second.why}` };
  let builder = 'unknown';
  try {
    const login = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))?.pull_request?.user?.login;
    if (login) builder = `github:${login}`;
  } catch {}
  const run = env.GITHUB_RUN_ID
    ? `ci:${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/attempts/${env.GITHUB_RUN_ATTEMPT ?? 1}`
    : 'ci:local';
  const set = new Set(JSON.parse(readFileSync(join(dir, 'shingles.json'), 'utf8')));
  const out = ['read.json'];
  writeFileSync(join(dir, 'read.json'), JSON.stringify(readDoc(meta, first.lines, { reader: 'reader', run, builder, set }), null, 1));
  if (second.lines.length) {
    const doc = { ...readDoc(meta, second.lines, { reader: 'second', run, builder, set }), second_of: 'read.json' };
    writeFileSync(join(dir, 'read-second.json'), JSON.stringify(doc, null, 1));
    out.push('read-second.json');
  }
  const status = readStatus([...first.lines, ...second.lines]);
  writeFileSync(join(dir, 'status.tsv'), `${status.state}\t${status.description}\n`);
  const unnoted = first.unnoted + (second.unnoted ?? 0);
  const flag = unnoted ? `; ${unnoted} BROKEN or NOT SHOWN picture(s) without the reader's picture_note` : '';
  return { ok: true, why: `${status.state}: ${status.description}; files: ${out.join(', ')}${flag}` };
}

function insideDir(dir, file) {
  try {
    if (!lstatSync(file).isFile()) return false;
    return realpathSync(file).startsWith(`${realpathSync(dir)}/`);
  } catch {
    return false;
  }
}

async function ciCarry({ repo, pull, token, wordsToken, workspace, src }) {
  const apiText = async (path, accept, auth = token) => {
    const res = await githubFetch(path, { headers: { authorization: `Bearer ${auth}`, accept } });
    const text = await res.text();
    if (res.status === 403 || res.status === 429) throw new Error(`GitHub ${res.status} on ${path.split('?')[0]}`);
    return { status: res.status, text };
  };
  const apiJson = async (path, auth = token) => {
    const r = await apiText(path, 'application/vnd.github+json', auth);
    if (r.status !== 200) throw new Error(`HTTP ${r.status} on ${path.split('?')[0]}`);
    return JSON.parse(r.text);
  };
  const baseRef = pull.base?.ref ?? REVIEW_BASE;
  const liveBaseResp = await apiText(`/repos/${repo}/commits/${encodeURIComponent(baseRef)}`, 'application/vnd.github.sha').catch(
    () => null,
  );
  const liveBase = liveBaseResp?.status === 200 && SHA40.test(liveBaseResp.text.trim()) ? liveBaseResp.text.trim().toLowerCase() : null;
  if (!liveBase) return null;

  const fetched = new Set();
  const readAt = async (sha, p) => {
    if (!fetched.has(sha)) {
      execFileSync('git', ['-C', workspace, 'fetch', '--no-tags', '--quiet', '--depth=1', 'origin', sha], { stdio: 'ignore' });
      fetched.add(sha);
    }
    return src.read(sha, p);
  };
  const headParents = async (sha) => {
    const c = await apiJson(`/repos/${repo}/commits/${sha}`);
    return Array.isArray(c?.parents) ? c.parents.map((p) => p?.sha) : null;
  };
  const isAncestor = async (anc, desc) => {
    if (String(anc).toLowerCase() === String(desc).toLowerCase()) return true;
    const c = await apiJson(`/repos/${repo}/compare/${anc}...${desc}?per_page=1`);
    return c?.behind_by === 0 && ['ahead', 'identical'].includes(c?.status);
  };
  const mainFilesBetween = async (p1, base) => {
    const meta = await apiJson(`/repos/${repo}/compare/${base}...${p1}?per_page=1`);
    const oldBase = String(meta?.merge_base_commit?.sha ?? '').toLowerCase();
    if (!SHA40.test(oldBase)) return null;
    if (oldBase === String(base).toLowerCase()) return [];
    const cmp = await apiJson(`/repos/${repo}/compare/${oldBase}...${base}?per_page=1`);
    return compareFilesOf(cmp);
  };
  const diffOf = async (sha) => {
    const r = await apiText(`/repos/${repo}/compare/${liveBase}...${sha}`, 'application/vnd.github.v3.diff');
    return r.status === 200 ? r.text : null;
  };
  const priorArtifact = async (p1) => {
    const branch = pull.head?.ref;
    if (!branch) return null;
    const q = `event=pull_request_target&branch=${encodeURIComponent(branch)}&per_page=100`;
    const runs = ((await apiJson(`/repos/${repo}/actions/workflows/ci-review.yml/runs?${q}`)).workflow_runs ?? [])
      .filter(
        (r) =>
          r?.path === REVIEW_WORKFLOW &&
          r?.event === 'pull_request_target' &&
          String(r?.head_sha ?? '').toLowerCase() === p1 &&
          (r?.pull_requests ?? []).some((p) => Number(p?.number) === Number(pull.number) && p?.base?.ref === REVIEW_BASE),
      )
      .sort((a, b) => (Date.parse(a?.created_at ?? '') || 0) - (Date.parse(b?.created_at ?? '') || 0));
    const name = `proof-v2-read-${p1}`;
    for (const run of runs) {
      const arts = (await apiJson(`/repos/${repo}/actions/runs/${run.id}/artifacts?name=${encodeURIComponent(name)}`)).artifacts ?? [];
      const found = arts.find((a) => a?.name === name && !a?.expired);
      if (!found) continue;
      const scratch = mkdtempSync(join(tmpdir(), 'proof-read-carry-'));
      try {
        const zip = join(scratch, 'a.zip');
        const out = openSync(zip, 'w');
        try {
          runGh(['api', `repos/${repo}/actions/artifacts/${found.id}/zip`], { stdio: ['ignore', out, 'pipe'] });
        } finally {
          closeSync(out);
        }
        execFileSync('sh', ['-c', 'unzip -qo "$1" -d "$2" && rm -f "$1" && find "$2" -type l -delete', 'sh', zip, scratch], {
          stdio: ['ignore', 'ignore', 'pipe'],
        });
        const primaryPath = join(scratch, 'read.json');
        if (!insideDir(scratch, primaryPath)) continue;
        const doc = JSON.parse(readFileSync(primaryPath, 'utf8'));
        const secondPath = join(scratch, 'read-second.json');
        const secondDoc = insideDir(scratch, secondPath) ? JSON.parse(readFileSync(secondPath, 'utf8')) : null;
        return { doc, secondDoc };
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
    return null;
  };
  const wordsUnchanged = async (oldRef, newRef) => {
    if (!wordsToken) return false;
    const cmp = await apiJson(`/repos/INTAFACED/project-state/compare/${oldRef}...${newRef}?per_page=1`, wordsToken);
    const files = compareFilesOf(cmp);
    if (!files) return false;
    return !files.some((f) => JOURNEY_WORDS_PATH.test(f));
  };
  return { base: liveBase, readAt, headParents, isAncestor, mainFilesBetween, diffOf, priorArtifact, wordsUnchanged };
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const dir = rest.filter((a) => !a.startsWith('--')).at(-1);
  const arg = (n) => (rest.includes(n) ? rest[rest.indexOf(n) + 1] : undefined);
  if (cmd === 'prepare') {
    const { GITHUB_REPOSITORY: repo, GITHUB_EVENT_PATH: path, GH_TOKEN, PROJECT_STATE_READ_TOKEN: words } = process.env;
    const pull = JSON.parse(readFileSync(path, 'utf8')).pull_request;
    if (!pull?.base?.sha || !pull?.head?.sha) throw new Error('not a pull request event with a base and head sha');
    if (pull.head.repo?.full_name !== repo) throw new Error('a pull request from a fork gets no read');
    const src = ciSource(repo, GH_TOKEN, process.env.GITHUB_WORKSPACE);
    const carry = await ciCarry({
      repo,
      pull,
      token: GH_TOKEN,
      wordsToken: words,
      workspace: process.env.GITHUB_WORKSPACE ?? '.',
      src,
    }).catch(() => null);
    return void console.log(
      await writeReads(dir, {
        src,
        base: carry?.base ?? pull.base.sha,
        head: pull.head.sha,
        pr: pull.number,
        title: pull.title ?? '',
        body: pull.body ?? '',
        loadWords: async () => {
          if (!words) throw new Error('no PROJECT_STATE_READ_TOKEN, so the step words are unreadable');
          return readWordsApi(words);
        },
        runId: process.env.GITHUB_RUN_ID ?? null,
        carry,
      }),
    );
  }
  if (cmd === 'local')
    return void console.log(
      await writeReads(dir, {
        src: gitSource(arg('--repo'), arg('--base')),
        base: arg('--base'),
        head: arg('--head'),
        pr: arg('--pr') ?? 'local',
        title: arg('--title') ?? '',
        loadWords: async () => readWordsLocal(arg('--words')),
        runId: arg('--run-id') ?? null,
      }),
    );
  if (cmd === 'read') {
    const v = cmdRead(dir);
    if (!v.ok) {
      console.error(`::warning::no proof read of this head: ${v.why} (it blocks nothing; a re-run of the job reads again)`);
      process.exit(1);
    }
    return void console.log(`proof read: ${v.why}`);
  }
  console.error(
    'usage: step-read.mjs prepare|read <dir> | local --repo <clone> --base <sha> --head <sha> --words <dir> [--run-id <n>] <dir>',
  );
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().catch((e) => {
    console.error(`::warning::step-read: ${e.message} (it blocks nothing)`);
    process.exit(1);
  });
