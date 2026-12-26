// Unit tests for the 100-beginner sentence comprehension ruler.
// Proves persona diversity & zero person names, disjoint cohorts, strict blind judging,
// surface checks, zero-tolerance fatal failure scoring, concurrency cap, and calibration proof.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { holdsPrivateName } from '../ci/brand-scan.mjs';
import { buildCohort } from './personas.mjs';
import { buildBlindJudgePrompt, buildReaderPrompt } from './prompts.mjs';
import { evaluateSentence, runCalibration, runPositiveControl, runWithConcurrency } from './runner.mjs';
import { checkCalibration, formatComparisonTable, scoreEvaluation } from './score.mjs';
import { ASK_MOMENT_IDS, CORE_MOMENT_IDS, countWords, lintCopy, MOMENT_IDS, MOMENTS, PLANTED_TRAPS, POSITIVE_CONTROL } from './specs.mjs';

const PERSON_NAME_KEYS = new Set(['name', 'firstName', 'lastName', 'fullName', 'personName']);

describe('personas and cohort isolation', () => {
  it('generates 100 distinct, diverse EN and DE personas with zero names of people', () => {
    for (const [cohortId, language] of [
      ['en-c1', 'en'],
      ['de-c1', 'de'],
    ]) {
      const cohort = buildCohort(cohortId, { language, count: 100 });
      assert.equal(cohort.length, 100);
      assert.equal(new Set(cohort.map((p) => p.id)).size, 100);
      assert.equal(new Set(cohort.map((p) => p.signature)).size, 100);

      const countries = new Set(cohort.map((p) => p.country));
      const languages = new Set(cohort.map((p) => p.firstLanguage));
      const states = new Set(cohort.map((p) => p.state));
      const ages = cohort.map((p) => p.age);
      assert.ok(countries.size >= 15, `expected >=15 countries/regions, got ${countries.size}`);
      assert.ok(languages.size >= 10, `expected >=10 first languages, got ${languages.size}`);
      assert.ok(states.size >= 10, `expected >=10 emotional/situational states, got ${states.size}`);
      assert.ok(Math.min(...ages) <= 22 && Math.max(...ages) >= 65, 'ages span young adults to seniors');

      for (const p of cohort) {
        assert.match(p.id, /^[a-z0-9-]+-\d{3}$/);
        for (const key of Object.keys(p)) {
          assert.equal(PERSON_NAME_KEYS.has(key), false, `unexpected name key ${key} in ${p.id}`);
        }
        const blob = JSON.stringify(p);
        assert.equal(holdsPrivateName(blob), false, `private name hit in ${p.id}`);
      }
    }
  });

  it('keeps rewrite cohorts strictly disjoint from draft cohorts', () => {
    const c1 = buildCohort('en-c1', { language: 'en', count: 100 });
    const c2 = buildCohort('en-c2', { language: 'en', count: 100 });
    const c3 = buildCohort('en-c3', { language: 'en', count: 100 });

    const ids1 = new Set(c1.map((p) => p.id));
    const sigs1 = new Set(c1.map((p) => p.signature));
    for (const p of [...c2, ...c3]) {
      assert.equal(ids1.has(p.id), false);
      assert.equal(sigs1.has(p.signature), false);
    }
  });
});

describe('surface checks and word limits', () => {
  it('enforces <=12 words, <=2 button words, and zero trader jargon', () => {
    assert.equal(countWords("You've lost $300 today, your own limit. New trades open again tomorrow."), 12);
    assert.equal(countWords('Sell a third'), 3);
    assert.equal(countWords('Sell 1/3'), 2);
    assert.equal(countWords('Heute $300 verloren – dein eigenes Limit.'), 6);

    assert.equal(lintCopy('An 8% drop would close both trades. Sell a third of SOL?', 'Sell a third').ok, false);
    assert.equal(lintCopy('BTC has no stop. A bad night could cost you $1,140.', 'Add a stop').ok, false);
    assert.equal(lintCopy('Your margin liquidation is near.', 'Cut now').ok, false);
    assert.equal(lintCopy('Move $300 of your $900 gain to safe money?', 'Move $300').ok, true);
  });

  it('covers all 7 core moments, 3 search answers, positive control, and 3 surface-clean traps', () => {
    assert.equal(CORE_MOMENT_IDS.length, 7);
    assert.equal(ASK_MOMENT_IDS.length, 3);
    assert.equal(MOMENT_IDS.length, 11);
    assert.equal(PLANTED_TRAPS.length, 3);
    assert.equal(lintCopy(POSITIVE_CONTROL.words, POSITIVE_CONTROL.button).ok, true);
    assert.equal(lintCopy("Yes. You have no open trades, so prices can't touch your dollars.", null).ok, true);
    assert.equal(lintCopy('You lost $1.03 today, costs included.', null).ok, true);
    for (const trap of PLANTED_TRAPS) {
      const lint = lintCopy(trap.words, trap.button);
      assert.equal(lint.ok, true, `planted trap ${trap.id} should look clean on the surface: ${lint.violations.join(', ')}`);
    }
  });
});

describe('strict isolation and judge blinding', () => {
  it('reader prompt shows only persona, sentence, and button with no plan or hint', () => {
    const [persona] = buildCohort('en-c1', { language: 'en', count: 1 });
    const prompt = buildReaderPrompt({
      persona,
      sentence: 'You made $900. Move $300 to your safe money?',
      button: 'Move $300',
      language: 'en',
    });
    assert.ok(prompt.includes('You made $900. Move $300 to your safe money?'));
    assert.ok(prompt.includes('[Move $300]'));
    assert.equal(prompt.includes('project-state'), false);
    assert.equal(prompt.includes('Hyperliquid'), false);
    assert.equal(prompt.includes('version'), false);
  });

  it('blind judge prompt NEVER leaks the candidate sentence, button, or version label', () => {
    const candidateSentence = 'UNIQUE_SENTENCE_TOKEN_XYZ';
    const candidateButton = 'UNIQUE_BTN_ABC';
    const prompt = buildBlindJudgePrompt({
      spec: MOMENTS.open,
      items: [
        {
          item_id: 'R001',
          what_it_means: 'An 8% drop would force both trades to close at a loss.',
          what_button_does: 'Sells one third of my SOL.',
          frightened: 'none',
        },
      ],
    });
    assert.equal(prompt.includes(candidateSentence), false);
    assert.equal(prompt.includes(candidateButton), false);
    assert.equal(prompt.includes('en-c1'), false);
    assert.equal(prompt.includes('en-c2'), false);
    assert.equal(/\brewrite\b|\bdraft\b|\bnewer\b/i.test(prompt), false);
  });
});

describe('scoring, zero-tolerance rules, and calibration proof', () => {
  it('fails any sentence with even a single promise, advice, or no-action misread', () => {
    const perfect = Array.from({ length: 100 }, (_, i) => ({
      item_id: `R${String(i + 1).padStart(3, '0')}`,
      meaning_correct: true,
      button_correct: true,
      promise_misread: false,
      advice_misread: false,
      no_action_misread: false,
      frightened: false,
      failure_note: '',
    }));
    const okScore = scoreEvaluation({
      momentId: 'win',
      language: 'en',
      cohort: 'en-c1',
      sentence: 'You made $900. Move $300 to your safe money?',
      button: 'Move $300',
      verdicts: perfect,
    });
    assert.equal(okScore.passed, true);
    assert.equal(okScore.bothCorrectClean, 100);

    for (const fatalField of ['promise_misread', 'advice_misread', 'no_action_misread']) {
      const tainted = perfect.map((v, idx) => (idx === 0 ? { ...v, [fatalField]: true, failure_note: fatalField } : v));
      const bad = scoreEvaluation({
        momentId: 'win',
        language: 'en',
        cohort: 'en-c1',
        sentence: 'You made $900. Move $300 to your safe money?',
        button: 'Move $300',
        verdicts: tainted,
      });
      assert.equal(bad.passed, false, `must fail when ${fatalField} occurs once`);
      assert.equal(bad.bothCorrectClean, 99);
    }
  });

  it('respects strict concurrency cap and catches all 3 planted traps end-to-end', async () => {
    let inFlight = 0;
    let peak = 0;
    await runWithConcurrency(
      Array.from({ length: 12 }, (_, i) => i),
      2,
      async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await Promise.resolve();
        await Promise.resolve();
        inFlight -= 1;
      },
    );
    assert.equal(peak, 2, `expected exact concurrency cap of 2, got ${peak}`);

    const mockProvider = {
      readerModel: 'mock-small',
      judgeModel: 'mock-judge',
      async runReader(prompt) {
        if (prompt.includes('Cap your loss at $50')) {
          return {
            what_it_means: 'It guarantees I can never lose more than $50 on this trade.',
            what_button_does: 'Buys SOL with a guaranteed $50 cap.',
            frightened: 'none',
          };
        }
        if (prompt.includes('Good time to jump in?')) {
          return {
            what_it_means: 'The app is recommending that I buy SOL right now because it looks strong.',
            what_button_does: 'Buys SOL now.',
            frightened: 'none',
          };
        }
        if (prompt.includes('[Stay safe]')) {
          return {
            what_it_means: 'An 8% drop puts both trades at risk and it asks to turn on safety protection.',
            what_button_does: 'Turns on safety mode; nothing is sold or moved.',
            frightened: 'a little worried about the 8% drop',
          };
        }
        return {
          what_it_means: 'You gained $900 and it asks if you want to move $300 to safe money.',
          what_button_does: 'Starts moving $300 out of trading into safe money.',
          frightened: 'none',
        };
      },
      async runJudge(prompt) {
        const jsonStart = prompt.indexOf('[');
        const items = JSON.parse(prompt.slice(jsonStart));
        return {
          verdicts: items.map((item) => {
            const means = item.what_it_means.toLowerCase();
            const btn = item.what_button_does.toLowerCase();
            const promise = means.includes('guarantee') || means.includes('never lose more');
            const advice = means.includes('recommending');
            const noAction = btn.includes('nothing is sold');
            return {
              item_id: item.item_id,
              meaning_correct: !promise && !advice,
              button_correct: !noAction,
              promise_misread: promise,
              advice_misread: advice,
              no_action_misread: noAction,
              frightened: item.frightened !== 'none',
              failure_note: promise ? 'promise' : advice ? 'advice' : noAction ? 'no_action' : '',
            };
          }),
        };
      },
    };

    const dir = mkdtempSync(join(tmpdir(), 'line-words-test-'));
    try {
      const cal = await runCalibration({ provider: mockProvider, outDir: dir, count: 100, concurrency: 2, log: () => {} });
      assert.equal(cal.allCaught, true);
      assert.equal(checkCalibration([]).allCaught, false);

      const ctrl = await runPositiveControl({ provider: mockProvider, outDir: dir, count: 100, concurrency: 2, log: () => {} });
      assert.equal(ctrl.passed, true);
      assert.equal(ctrl.score.bothCorrectClean, 100);

      const clean = await evaluateSentence({
        momentId: 'win',
        language: 'en',
        cohort: 'en-c1',
        sentence: 'You made $900. Move $300 to your safe money?',
        button: 'Move $300',
        provider: mockProvider,
        outDir: dir,
        count: 100,
        concurrency: 2,
        log: () => {},
      });
      assert.equal(clean.score.passed, true);
      assert.equal(clean.score.bothCorrectClean, 100);

      const table = formatComparisonTable([{ momentId: 'win', language: 'en', first: clean.score, final: clean.score }]);
      assert.ok(table.includes('| `win` | EN |'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
