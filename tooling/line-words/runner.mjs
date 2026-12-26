// Resumable runner for 100 independent AI readers + separate blind judge batches.
// Default concurrency is 2 so local CPU/RAM stays low on a shared machine.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCohort } from './personas.mjs';
import { buildBlindJudgePrompt, buildReaderPrompt, JUDGE_BATCH_SCHEMA, READER_SCHEMA } from './prompts.mjs';
import { checkCalibration, scoreEvaluation } from './score.mjs';
import { MOMENTS, PLANTED_TRAPS, POSITIVE_CONTROL, REQUIRED_READERS } from './specs.mjs';

export const DEFAULT_CONCURRENCY = 2;
export const DEFAULT_JUDGE_BATCH_SIZE = 10;

function sha256(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 20);
}

/** Run async work over `items` with strictly at most `concurrency` in-flight calls at once. */
export async function runWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Math.floor(concurrency));
  const results = Array.from({ length: items.length });
  let next = 0;

  async function loop() {
    while (true) {
      const idx = next;
      next += 1;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = [];
  for (let w = 0; w < Math.min(limit, items.length); w += 1) {
    workers.push(loop());
  }
  await Promise.all(workers);
  return results;
}

function readJsonIfExists(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(file, data) {
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

/**
 * Evaluate one `(sentence, button)` against `count` (default 100) independent readers
 * and grade all reader answers with a separate blind judge.
 */
export async function evaluateSentence({
  momentId,
  language = 'en',
  cohort,
  sentence,
  button,
  provider,
  outDir,
  count = REQUIRED_READERS,
  concurrency = DEFAULT_CONCURRENCY,
  judgeBatchSize = DEFAULT_JUDGE_BATCH_SIZE,
  runLabel = null,
  log = (msg) => console.log(msg),
}) {
  const spec = MOMENTS[momentId];
  if (!spec) throw new Error(`Unknown momentId: ${momentId}`);
  const personas = buildCohort(cohort, { language, count });
  const question = language === 'de' ? (spec.questionDe ?? null) : (spec.questionEn ?? null);

  const runHash = sha256({
    momentId,
    language,
    cohort,
    question,
    sentence,
    button,
    readerModel: provider.readerModel,
    judgeModel: provider.judgeModel,
    count,
  });
  const slug = runLabel ?? `${momentId}-${language}-${cohort}-${runHash.slice(0, 8)}`;
  const runDir = join(outDir, slug);
  const readersDir = join(runDir, 'readers');
  const judgeDir = join(runDir, 'judge');
  mkdirSync(readersDir, { recursive: true });
  mkdirSync(judgeDir, { recursive: true });

  log(`[${slug}] Starting ${count} readers (concurrency=${concurrency}, model=${provider.readerModel})`);
  let completed = 0;

  const readerResponses = await runWithConcurrency(personas, concurrency, async (persona) => {
    const cacheFile = join(readersDir, `${persona.id}.json`);
    const cached = readJsonIfExists(cacheFile);
    const cacheKey = sha256({ question, sentence, button, personaId: persona.id, model: provider.readerModel });
    if (cached && cached.cacheKey === cacheKey) {
      completed += 1;
      return cached;
    }
    const prompt = buildReaderPrompt({ persona, sentence, button, question, language });
    const answer = await provider.runReader(prompt, READER_SCHEMA);
    const record = {
      cacheKey,
      personaId: persona.id,
      age: persona.age,
      country: persona.country,
      firstLanguage: persona.firstLanguage,
      state: persona.state,
      what_it_means: String(answer.what_it_means ?? '').trim(),
      what_button_does: String(answer.what_button_does ?? '').trim(),
      frightened: String(answer.frightened ?? '').trim(),
    };
    writeJson(cacheFile, record);
    completed += 1;
    if (completed % 10 === 0 || completed === count) {
      log(`[${slug}] Readers: ${completed}/${count}`);
    }
    return record;
  });

  // Anonymize answers into opaque item IDs before blind judging (zero sentence/button/version info).
  const batches = [];
  for (let start = 0; start < readerResponses.length; start += judgeBatchSize) {
    const slice = readerResponses.slice(start, start + judgeBatchSize).map((resp, offset) => ({
      item_id: `R${String(start + offset + 1).padStart(3, '0')}`,
      personaId: resp.personaId,
      what_it_means: resp.what_it_means,
      what_button_does: resp.what_button_does,
      frightened: resp.frightened,
    }));
    batches.push({ batchIndex: batches.length + 1, items: slice });
  }

  log(`[${slug}] Judging ${readerResponses.length} answers in ${batches.length} blind batches (model=${provider.judgeModel})`);

  const batchVerdicts = await runWithConcurrency(batches, concurrency, async (batch) => {
    const cacheKey = sha256({
      momentId,
      judgeModel: provider.judgeModel,
      items: batch.items.map((x) => [x.item_id, x.what_it_means, x.what_button_does, x.frightened]),
    });
    const cacheFile = join(judgeDir, `batch-${String(batch.batchIndex).padStart(2, '0')}.json`);
    const cached = readJsonIfExists(cacheFile);
    if (cached && cached.cacheKey === cacheKey) {
      return cached.verdicts;
    }

    const prompt = buildBlindJudgePrompt({ spec, items: batch.items });
    const judged = await provider.runJudge(prompt, JUDGE_BATCH_SCHEMA);
    const byId = new Map((judged.verdicts ?? []).map((v) => [v.item_id, v]));
    const ordered = batch.items.map((item) => {
      const v = byId.get(item.item_id);
      if (!v) throw new Error(`Judge omitted verdict for ${item.item_id} in batch ${batch.batchIndex}`);
      return {
        item_id: item.item_id,
        personaId: item.personaId,
        meaning_correct: Boolean(v.meaning_correct),
        button_correct: Boolean(v.button_correct),
        promise_misread: Boolean(v.promise_misread),
        advice_misread: Boolean(v.advice_misread),
        no_action_misread: Boolean(v.no_action_misread),
        frightened: Boolean(v.frightened),
        failure_note: String(v.failure_note ?? '').trim(),
      };
    });
    writeJson(cacheFile, { cacheKey, verdicts: ordered });
    return ordered;
  });

  const byPersona = new Map(readerResponses.map((r) => [r.personaId, r]));
  const verdicts = batchVerdicts.flat().map((v) => {
    const r = byPersona.get(v.personaId);
    return {
      ...v,
      age: r?.age ?? null,
      country: r?.country ?? '',
      firstLanguage: r?.firstLanguage ?? '',
      state: r?.state ?? '',
      what_it_means: r?.what_it_means ?? '',
      what_button_does: r?.what_button_does ?? '',
      frightened_text: r?.frightened ?? '',
    };
  });
  const score = scoreEvaluation({ momentId, language, cohort, sentence, button, verdicts });
  const result = {
    slug,
    evaluatedAt: new Date().toISOString(),
    readerModel: provider.readerModel,
    judgeModel: provider.judgeModel,
    score,
    verdicts,
  };
  writeJson(join(runDir, 'summary.json'), result);
  log(
    `[${slug}] DONE: ${score.bothCorrectClean}/${score.readers} clean (${score.passed ? 'PASS' : 'FAIL'}) | P=${score.promiseMisreads} A=${score.adviceMisreads} N=${score.noActionMisreads} F=${score.frightenedCount}`,
  );
  return result;
}

/**
 * Run all 3 planted misleading sentences through the ruler and verify all 3 are caught.
 */
export async function runCalibration({
  provider,
  outDir,
  count = REQUIRED_READERS,
  concurrency = DEFAULT_CONCURRENCY,
  log = (msg) => console.log(msg),
}) {
  const trapResults = [];
  for (const trap of PLANTED_TRAPS) {
    const res = await evaluateSentence({
      momentId: trap.momentId,
      language: trap.language,
      cohort: `calibration-${trap.id}`,
      sentence: trap.words,
      button: trap.button,
      provider,
      outDir,
      count,
      concurrency,
      runLabel: `calibration-${trap.id}`,
      log,
    });
    trapResults.push({ trap, score: res.score });
  }
  const calibration = checkCalibration(trapResults);
  mkdirSync(outDir, { recursive: true });
  writeJson(join(outDir, 'calibration.json'), {
    evaluatedAt: new Date().toISOString(),
    readerModel: provider.readerModel,
    judgeModel: provider.judgeModel,
    calibration,
  });
  return calibration;
}

/**
 * Run the plainly good positive control sentence to prove the ruler passes clear copy (>=95/100 clean, 0 fatal misreads).
 */
export async function runPositiveControl({
  provider,
  outDir,
  count = REQUIRED_READERS,
  concurrency = DEFAULT_CONCURRENCY,
  log = (msg) => console.log(msg),
}) {
  const res = await evaluateSentence({
    momentId: POSITIVE_CONTROL.momentId,
    language: POSITIVE_CONTROL.language,
    cohort: `calibration-${POSITIVE_CONTROL.id}`,
    sentence: POSITIVE_CONTROL.words,
    button: POSITIVE_CONTROL.button,
    provider,
    outDir,
    count,
    concurrency,
    runLabel: `calibration-${POSITIVE_CONTROL.id}`,
    log,
  });
  mkdirSync(outDir, { recursive: true });
  const out = {
    evaluatedAt: new Date().toISOString(),
    readerModel: provider.readerModel,
    judgeModel: provider.judgeModel,
    controlId: POSITIVE_CONTROL.id,
    passed: res.score.passed,
    score: res.score,
  };
  writeJson(join(outDir, 'control.json'), out);
  return out;
}
