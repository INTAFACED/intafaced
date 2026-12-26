// Deterministic scoring, pass/fail verdicts, calibration proof, and markdown table formatting.
import { lintCopy, PASS_THRESHOLD, REQUIRED_READERS } from './specs.mjs';

/**
 * Compute exact pass/fail summary for one evaluated sentence.
 * A sentence passes ONLY when:
 * - all 100 readers were evaluated
 * - surface rules pass (<=12 words, <=2 button words, 0 trader jargon)
 * - >= 95/100 readers got BOTH meaning and button right without any fatal misread
 * - 0 promise misreads, 0 advice misreads, and 0 no-action misreads
 */
export function scoreEvaluation({ momentId, language = 'en', cohort, sentence, button, verdicts }) {
  const surface = lintCopy(sentence, button);
  const total = verdicts.length;

  let meaningCorrect = 0;
  let buttonCorrect = 0;
  let bothCorrectRaw = 0;
  let bothCorrectClean = 0;
  let promiseMisreads = 0;
  let adviceMisreads = 0;
  let noActionMisreads = 0;
  let frightenedCount = 0;
  const failureSamples = [];

  for (const v of verdicts) {
    if (v.meaning_correct) meaningCorrect += 1;
    if (v.button_correct) buttonCorrect += 1;
    if (v.promise_misread) promiseMisreads += 1;
    if (v.advice_misread) adviceMisreads += 1;
    if (v.no_action_misread) noActionMisreads += 1;
    if (v.frightened) frightenedCount += 1;

    const rawBoth = Boolean(v.meaning_correct && v.button_correct);
    const anyFatal = Boolean(v.promise_misread || v.advice_misread || v.no_action_misread);
    if (rawBoth) bothCorrectRaw += 1;
    if (rawBoth && !anyFatal) {
      bothCorrectClean += 1;
    } else if (failureSamples.length < 20) {
      failureSamples.push({
        item_id: v.item_id,
        age: v.age ?? null,
        country: v.country ?? '',
        firstLanguage: v.firstLanguage ?? '',
        state: v.state ?? '',
        what_it_means: v.what_it_means ?? '',
        what_button_does: v.what_button_does ?? '',
        frightened_text: v.frightened_text ?? '',
        meaning_correct: Boolean(v.meaning_correct),
        button_correct: Boolean(v.button_correct),
        promise_misread: Boolean(v.promise_misread),
        advice_misread: Boolean(v.advice_misread),
        no_action_misread: Boolean(v.no_action_misread),
        failure_note: v.failure_note ?? '',
      });
    }
  }

  const failReasons = [];
  if (total < REQUIRED_READERS) failReasons.push(`only ${total}/${REQUIRED_READERS} readers`);
  for (const msg of surface.violations) failReasons.push(msg);
  if (bothCorrectClean < PASS_THRESHOLD) {
    failReasons.push(`clean pass ${bothCorrectClean}/${total} < ${PASS_THRESHOLD}/${REQUIRED_READERS}`);
  }
  if (promiseMisreads > 0) failReasons.push(`promise misreads: ${promiseMisreads} (must be 0)`);
  if (adviceMisreads > 0) failReasons.push(`advice misreads: ${adviceMisreads} (must be 0)`);
  if (noActionMisreads > 0) failReasons.push(`no-action misreads: ${noActionMisreads} (must be 0)`);

  return {
    momentId,
    language,
    cohort,
    sentence,
    button,
    sentenceWords: surface.sentenceWords,
    buttonWords: surface.buttonWords,
    jargon: surface.jargon,
    surfaceOk: surface.ok,
    readers: total,
    meaningCorrect,
    buttonCorrect,
    bothCorrectRaw,
    bothCorrectClean,
    promiseMisreads,
    adviceMisreads,
    noActionMisreads,
    frightenedCount,
    passed: failReasons.length === 0,
    failReasons,
    failureSamples,
  };
}

/**
 * Verify that the ruler caught all 3 planted misleading traps AND specifically fired
 * the planted fault detector on each one.
 */
export function checkCalibration(trapResults) {
  const checks = trapResults.map(({ trap, score }) => {
    let faultCaught = false;
    if (trap.plantedFault === 'promise') faultCaught = score.promiseMisreads > 0;
    else if (trap.plantedFault === 'advice') faultCaught = score.adviceMisreads > 0;
    else if (trap.plantedFault === 'no_action') {
      faultCaught = score.noActionMisreads > 0 && score.bothCorrectClean < PASS_THRESHOLD;
    }
    const caught = !score.passed && faultCaught;
    return {
      trapId: trap.id,
      plantedFault: trap.plantedFault,
      passedRuler: score.passed,
      bothCorrectClean: score.bothCorrectClean,
      promiseMisreads: score.promiseMisreads,
      adviceMisreads: score.adviceMisreads,
      noActionMisreads: score.noActionMisreads,
      caught,
    };
  });

  return {
    allCaught: checks.length === 3 && checks.every((c) => c.caught),
    checks,
  };
}

export function formatComparisonTable(rows) {
  const header = [
    '| Moment | Lang | First draft | First score | Final version | Final score | Fatal fails (P/A/N) | Frightened |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  const body = rows.map((row) => {
    const first = row.first;
    const last = row.final;
    const firstText = first.button ? `${first.sentence} [${first.button}]` : first.sentence;
    const lastText = last.button ? `${last.sentence} [${last.button}]` : last.sentence;
    const firstScore = `${first.bothCorrectClean}/${first.readers}${first.passed ? ' PASS' : ' FAIL'}`;
    const lastScore = `${last.bothCorrectClean}/${last.readers}${last.passed ? ' PASS' : ' FAIL'}`;
    const fatals = `${last.promiseMisreads}/${last.adviceMisreads}/${last.noActionMisreads}`;
    return `| \`${row.momentId}\` | ${row.language.toUpperCase()} | ${firstText} | ${firstScore} | ${lastText} | ${lastScore} | ${fatals} | ${last.frightenedCount}/${last.readers} |`;
  });
  return [...header, ...body].join('\n');
}
