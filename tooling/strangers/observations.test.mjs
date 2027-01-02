// The report tells three things apart: that a walk got through, what a newcomer struggled with on the way, and that
// nobody was there to see. On 3f162a8987 a walk with a wrong press read like a smooth one, and a replay nobody
// watched read "0 misread sentences".
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gradeStrangerRun, renderScoreboardMarkdown, summarizeScoreboard } from './scoreboard.mjs';
import { OPENING_PAUSE_MS, STEP_PAUSE_MS, addTimes, scriptedStepMs, splitTime } from './walk-clock.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STAGES = ['signIn', 'tradeWithStop', 'closeTrade', 'withdraw'];
const stagesUpTo = (n) => Object.fromEntries(STAGES.map((name, i) => [name, { ok: i < n, durationMs: 0, stuck: false }]));

const watched = [{ by: 'newcomer', time: null }];
const replayed = [{ by: 'replay', time: { elapsedMs: 10_000, pauseMs: 3_900, syncMs: 2_000, appMs: 0 } }];

const run = (more = {}) => ({
  id: 1,
  runKey: 'stranger-1',
  persona: 'newcomer',
  buildSha: '3f162a8987',
  recordedAt: '2026-12-29T00:00:00.000Z',
  stages: stagesUpTo(4),
  invariants: {
    amountChecks: [{ label: 'withdrawal', shown: '12', expected: '12' }],
    entryOrderCount: 1,
    moneyMode: 'test',
    venueId: 'intafaced-practice',
    contactedHosts: ['localhost:3210'],
  },
  ...more,
});

const hesitation = { step: 3, stage: 'tradeWithStop', durationMs: 8_000, reason: 'where is the stop?' };
const wrongPress = { step: 4, stage: 'tradeWithStop', target: 'Buy coin', expected: 'a futures order', actual: 'spot' };
const misread = { step: 5, stage: 'withdraw', screenText: 'Move out', understoodAs: 'deposit', actualMeaning: 'withdraw' };
const appWait = { step: 6, stage: 'closeTrade', reason: 'Reading your account', ms: 12_000, appMs: 12_000 };

const report = (...runs) => renderScoreboardMarkdown(summarizeScoreboard(runs));
const seen = (input) => summarizeScoreboard([input]).observations.runs[0];
const rowOf = (words) => words.split('\n').find((line) => line.startsWith('| 1 | newcomer | '));

describe('a walk that got through, and what was hard about it', () => {
  for (const [name, more, inRow, inWords] of [
    [
      'a wrong press',
      { wrongPresses: [wrongPress] },
      '1 wrong press',
      'step 4 (tradeWithStop): pressed "Buy coin", expected a futures order, got spot',
    ],
    [
      'a misread sentence',
      { misreadSentences: [misread] },
      '1 misread sentence',
      'step 5 (withdraw): read "Move out" as "deposit"; it means "withdraw"',
    ],
    [
      'a hesitation of 8 seconds',
      { hesitations: [hesitation] },
      '1 hesitation',
      'step 3 (tradeWithStop): hesitated 8.0s: where is the stop?',
    ],
    [
      'a wait of 12 seconds',
      { waits: [appWait] },
      '1 long wait for the app',
      'step 6 (closeTrade): waited 12.0s for the app: Reading your account',
    ],
  ]) {
    it(`${name} alone: it still got through, and the report says what happened`, () => {
      const input = run({ walks: watched, ...more });
      const graded = gradeStrangerRun(input);
      assert.deepEqual([graded.outcome, graded.cleanPass, graded.neverStuck], ['clean', true, true], 'the verdict stays');
      const words = report(input);
      assert.ok(rowOf(words).startsWith(`| 1 | newcomer | completed | clean | ${inRow} |`), rowOf(words));
      assert.ok(words.includes(inWords), words);
      assert.match(words, /Friction seen:\*\* in 1 runs, 1 of which got through/);
    });
  }

  it('says "none reported" only where somebody watched', () => {
    assert.match(rowOf(report(run({ walks: watched }))), /\| clean \| none reported \|/);
    for (const [walks, words] of [
      [replayed, 'nobody watched'],
      [undefined, 'not recorded whether anybody watched'],
    ]) {
      const said = report(run({ walks }));
      assert.ok(rowOf(said).includes(`| clean | ${words} |`), rowOf(said));
      assert.match(said, /What was seen:\*\* hesitations not known · wrong presses not known · misread sentences not known/);
      assert.match(said, /Not known: no walk here is known to have been watched/);
      assert.doesNotMatch(said, /none reported \||\b0 (hesitations|wrong presses|misread)/);
    }
  });

  it('an old wait keeps its time and gets no cause', () => {
    const old = run({ waits: [{ step: 6, stage: 'closeTrade', reason: 'hold_text on Windows', ms: 12_000 }] });
    const { waiting, frictionSeen } = seen(old);
    assert.deepEqual(waiting, { elapsedMs: 12_000, pauseMs: 0, syncMs: 0, appMs: 0, unknownMs: 12_000 });
    assert.equal(frictionSeen, false);
    assert.match(rowOf(report(old)), /12\.0s cause not recorded/);
    assert.equal(seen(run({ totalWaitMs: 5_000 })).waiting.unknownMs, 5_000, 'a total without its waits too');
  });
});

describe('a walk that did not get through', () => {
  it('a true failure names the stages, and what the newcomer struggled with stands beside it', () => {
    const input = run({
      walks: watched,
      stages: stagesUpTo(2),
      wrongPresses: [wrongPress],
      stuckEvents: [{ step: 9, stage: 'closeTrade', reason: 'Close does nothing' }],
    });
    assert.equal(gradeStrangerRun(input).outcome, 'app failed');
    assert.match(rowOf(report(input)), /\| not completed: closeTrade, withdraw \| app failed \| 1 wrong press, stuck 1 time \|/);
  });

  it('what stopped a replay is a failure of the app, never the struggle of a newcomer', () => {
    const input = run({
      walks: replayed,
      stages: stagesUpTo(2),
      stuckEvents: [{ step: 9, stage: 'windows', reason: 'the app failed at step 9' }],
      recording: { findings: ['recording out of date at step 2: pressed by its place'], stoppedAt: 9 },
    });
    assert.match(rowOf(report(input)), /\| not completed: closeTrade, withdraw \| app failed \| nobody watched \|/);
  });

  it('a recording that went out of date leaves the rest not known', () => {
    const input = run({
      walks: replayed,
      stages: stagesUpTo(1),
      recording: { findings: ['recording out of date at step 7: no "Review" to press'], stoppedAt: 7 },
    });
    assert.match(
      rowOf(report(input)),
      /\| not known: the recording was out of date at step 7 \| recording out of date \| nobody watched \|/,
    );
  });
});

describe('where the time went', () => {
  it('takes off the pauses of the recordings there are, and the waits and holds written into them', () => {
    const dir = path.join(HERE, 'tapes');
    const tapes = fs.readdirSync(dir).map((file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
    const steps = tapes.flatMap((tape) => tape.steps);
    assert.ok(steps.length > 0);
    const time = addTimes([
      ...tapes.map(() => splitTime(1_000, { pauseMs: OPENING_PAUSE_MS })),
      ...steps.map((step) => splitTime(20_000, { pauseMs: STEP_PAUSE_MS + scriptedStepMs(step), syncMs: 500 })),
    ]);
    const written = steps.reduce((sum, step) => sum + scriptedStepMs(step), 0);
    assert.equal(time.pauseMs, tapes.length * 700 + steps.length * 800 + written);
    assert.equal(time.syncMs, steps.length * 500);
    assert.equal(time.elapsedMs, tapes.length * 1_000 + steps.length * 20_000);
    assert.equal(time.pauseMs + time.syncMs + time.appMs + time.unknownMs, time.elapsedMs);
  });

  it('counts the pauses that are written into a recording', () => {
    assert.equal(scriptedStepMs({ action: 'wait', seconds: 3 }), 3_000);
    assert.equal(scriptedStepMs({ action: 'wait', seconds: 60 }), 10_000);
    assert.equal(scriptedStepMs({ action: 'hold_text' }), 1_400);
    assert.equal(scriptedStepMs({ action: 'click_text' }), 0);
  });

  it('never explains more time than there was, and reads nonsense as nothing', () => {
    assert.deepEqual(splitTime(5_000, { pauseMs: 800, syncMs: 1_200 }), {
      elapsedMs: 5_000,
      pauseMs: 800,
      syncMs: 1_200,
      appMs: 0,
      unknownMs: 3_000,
    });
    assert.deepEqual(splitTime(1_000, { pauseMs: 800, syncMs: 900, appMs: 5 }), {
      elapsedMs: 1_000,
      pauseMs: 800,
      syncMs: 200,
      appMs: 0,
      unknownMs: 0,
    });
    assert.equal(splitTime(1_000, { pauseMs: -5, syncMs: 'x' }).unknownMs, 1_000);
  });

  it('shows the time of each walk, or that nobody measured it', () => {
    assert.match(report(run({ walks: replayed })), /\| 1 \| replay \| 10\.0s \| 3\.9s \| 2\.0s \| 0\.0s \| 4\.1s \|/);
    assert.match(report(run()), /\| 1 \| unknown \| not recorded \| not recorded \|/);
  });
});

describe('a session and its replay, merged', () => {
  const windows = { verifiedOnRealWindows: true, runnerOs: 'Windows' };
  const session = run({
    walks: watched,
    hesitations: [hesitation],
    waits: [{ step: 2, stage: 'signIn', reason: 'click_text response', ms: 2_500 }],
  });
  const replay = run({
    walks: replayed,
    windows,
    wrongPresses: [wrongPress],
    // This reason doesn't say "on Windows", so a second merge once counted it twice.
    waits: [{ step: 6, stage: 'closeTrade', reason: 'Reading your account', ms: 4_000, pauseMs: 800, syncMs: 700 }],
  });

  /** The ledger after the real tool merged these replays one after the other. */
  function merged(prior, replays, { times = 1, ledgerLines = [] } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strangers-merge-'));
    try {
      const [ledger, sessions, artifacts] = ['ledger', 'sessions', 'artifacts'].map((name) => path.join(dir, name));
      for (const one of [ledger, sessions, artifacts]) fs.mkdirSync(one);
      if (prior) {
        fs.mkdirSync(path.join(sessions, 's1'));
        fs.writeFileSync(path.join(sessions, 's1', 'run.json'), JSON.stringify(prior));
      }
      fs.writeFileSync(path.join(ledger, 'runs.jsonl'), ledgerLines.map((line) => `${JSON.stringify(line)}\n`).join(''));
      const boards = [];
      for (const one of replays.flatMap((each) => Array(times).fill(each))) {
        const board = summarizeScoreboard([]);
        fs.writeFileSync(path.join(artifacts, 'windows-results.json'), JSON.stringify({ ...board, runs: [gradeStrangerRun(one)] }));
        execFileSync(process.execPath, [path.join(HERE, 'merge-windows.mjs'), ledger, artifacts, sessions]);
        boards.push(JSON.parse(fs.readFileSync(path.join(ledger, 'scoreboard.json'), 'utf8')));
        // From here on only the ledger knows the session.
        fs.rmSync(path.join(sessions, 's1'), { recursive: true, force: true });
      }
      return { boards, words: fs.readFileSync(path.join(ledger, 'scoreboard.md'), 'utf8') };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  const countsOf = (board) => board.runs[0].counts;

  it('keeps what both saw, and a repeated merge changes nothing', () => {
    const { boards, words } = merged(session, [replay], { times: 3 });
    for (const board of boards) {
      assert.deepEqual(countsOf(board), {
        hesitations: 1,
        wrongPresses: 1,
        misreadSentences: 0,
        waitSeconds: 6.5,
        stuckEvents: 0,
        windowsFaults: 0,
      });
      assert.deepEqual(board.observations, boards[0].observations);
      assert.deepEqual([board.runs[0].outcome, board.streaks.realWindowsClean], ['clean', 1]);
      assert.deepEqual(
        board.runs[0].walks.map((walk) => walk.by),
        ['newcomer', 'replay'],
      );
    }
    assert.match(rowOf(words), /\| completed \| clean \| 1 hesitation, 1 wrong press \|/);
  });

  it('a newer replay takes the place of the older one, also without a session', () => {
    const newer = { ...replay, wrongPresses: [], waits: [] };
    const both = merged(session, [replay, newer]).boards.at(-1);
    assert.deepEqual([countsOf(both).hesitations, countsOf(both).wrongPresses, countsOf(both).waitSeconds], [1, 0, 2.5]);
    const alone = merged(null, [replay, newer]).boards.at(-1);
    assert.deepEqual([countsOf(alone).wrongPresses, countsOf(alone).waitSeconds], [0, 0]);
    assert.equal(alone.observations.notWatched, 1);
  });

  it('a session from before this keeps its events, and is not taken for a watched one', () => {
    const { walks: _, ...old } = session;
    const board = merged(old, [replay], { times: 2 }).boards.at(-1);
    assert.equal(countsOf(board).hesitations, 1);
    assert.deepEqual([board.observations.watched, board.observations.notRecorded], [0, 1]);
  });

  it('a line that was merged before this counts the same replay once', () => {
    const { walks: _, ...old } = gradeStrangerRun({ ...session, windows, waits: [...session.waits, ...replay.waits] });
    const { boards } = merged(null, [replay], { times: 2, ledgerLines: [old] });
    for (const board of boards) assert.equal(countsOf(board).waitSeconds, 6.5);
  });

  it('says where an outdated recording stopped the replay', () => {
    const stopped = { ...replay, stages: stagesUpTo(1), recording: { findings: ['recording out of date at step 7: gone'], stoppedAt: 7 } };
    assert.match(rowOf(merged(session, [stopped]).words), /\| not known: the recording was out of date at step 7 \|/);
  });

  // A newcomer's merged verdict could differ from their replay's (#20045). The replays below carry a time of their own.
  const later = (more) => ({ ...replay, recordedAt: '2026-12-30T00:00:00.000Z', ...more });
  const invariants = (more) => ({ ...run().invariants, ...more });
  const outdated = later({ stages: stagesUpTo(1), recording: { findings: ['recording out of date at step 7: gone'], stoppedAt: 7 } });
  const byItsPlace = later({ recording: { findings: ['recording out of date at step 2: pressed by its place'], stoppedAt: null } });
  const verdictsOf = ({ boards }) => boards.map((board) => board.runs[0].outcome);
  const withoutClock = (board) => ({ ...board, generatedAt: null });

  for (const [name, one, verdict] of [
    ['a clean replay', later(), 'clean'],
    ['a recording that stopped at step 7', outdated, 'recording out of date'],
    ['a recording that pressed by its place', byItsPlace, 'recording out of date'],
    ['a replay the app failed', later({ stages: stagesUpTo(2) }), 'app failed'],
  ]) {
    for (const [beside, prior] of [
      ['a clean session', session],
      ['no session', null],
    ]) {
      it(`${name} beside ${beside} keeps its verdict, however often it is merged`, () => {
        assert.equal(gradeStrangerRun(one).outcome, verdict);
        const { boards } = merged(prior, [one], { times: 3 });
        assert.deepEqual(verdictsOf({ boards }), [verdict, verdict, verdict]);
        for (const board of boards) {
          assert.deepEqual(withoutClock(board), withoutClock(boards[0]));
          assert.equal(board.streaks.realWindowsClean, verdict === 'clean' ? 1 : 0);
        }
      });
    }
  }

  it('a session that failed stays failed, whatever the replay says', () => {
    for (const failed of [
      { ...session, stages: stagesUpTo(2) },
      { ...session, stuckEvents: [{ step: 9, stage: 'closeTrade', reason: 'Close does nothing' }] },
      { ...session, windows: { clippedControls: ['Review'] } },
    ]) {
      for (const one of [later(), outdated, byItsPlace]) {
        assert.deepEqual(verdictsOf(merged(failed, [one], { times: 2 })), ['app failed', 'app failed']);
      }
    }
  });

  const broken = [
    ['exactAmounts', { amountChecks: [{ label: 'windows_withdrawal', shown: '11.99', expected: '12' }] }],
    ['exactAmounts', { amountChecks: [] }],
    ['noOrderTwice', { entryOrderCount: 2 }],
    ['noOrderTwice', { entryOrderCount: undefined }],
    ['noCrossUserData', { foreignMatches: ['somebody-else'] }],
    ['noKeyLeaks', { leaks: [{ kind: 'planted' }] }],
    ['noRealMoney', { moneyMode: 'live' }],
    ['noRealMoney', { moneyMode: undefined }],
    ['noRealMoney', { venueId: 'mainnet' }],
    ['noRealMoney', { venueId: undefined }],
    ['noRealMoney', { contactedHosts: ['api.exchange.example'] }],
  ];
  it('an invariant that failed or was not measured stays failed, and only that one', () => {
    for (const [name, more] of broken) {
      const bad = { invariants: invariants(more) };
      for (const [prior, replays] of [
        [{ ...session, ...bad }, [later(), outdated]],
        [session, [later(bad), later()]],
        [null, [later(bad), later()]],
      ]) {
        const { boards } = merged(prior, replays, { times: 2 });
        for (const board of boards) {
          const [{ outcome, invariants: seenThen }] = board.runs;
          const failed = Object.keys(seenThen).filter((key) => key !== 'ok' && !seenThen[key].ok);
          assert.deepEqual([outcome, failed], ['app failed', [name]], JSON.stringify(more));
          assert.equal(board.goalMet, false);
        }
        assert.deepEqual(boards[1].runs, boards[0].runs, 'a second merge changes nothing');
      }
    }
  });

  it('keeps a failed invariant of an earlier replay when the session is read from its file again', () => {
    const line = gradeStrangerRun({ ...session, windows, invariants: invariants({ entryOrderCount: 2 }) });
    assert.deepEqual(verdictsOf(merged(session, [later()], { times: 2, ledgerLines: [line] })), ['app failed', 'app failed']);
  });

  it('a newer recording that gets through takes the place of the outdated one', () => {
    for (const prior of [session, null]) {
      assert.deepEqual(verdictsOf(merged(prior, [outdated, later()])), ['recording out of date', 'clean']);
      assert.deepEqual(verdictsOf(merged(prior, [later(), outdated])), ['clean', 'recording out of date']);
    }
  });

  it('a line from before this: what the merge itself lost comes back, what may have failed stays', () => {
    const lost = gradeStrangerRun(gradeStrangerRun(replay));
    assert.equal(lost.outcome, 'app failed', 'the replay was clean, its orders and money mode were lost');
    assert.deepEqual(verdictsOf(merged(null, [replay], { ledgerLines: [lost] })), ['clean']);
    const unclear = gradeStrangerRun({ ...session, windows, walks: [...watched, ...replayed], stages: stagesUpTo(1) });
    assert.deepEqual(verdictsOf(merged(null, [outdated], { times: 2, ledgerLines: [unclear] })), ['app failed', 'app failed']);
  });
});

describe('an old scoreboard', () => {
  it('a ledger line without any of this is still read', () => {
    const { walks: _, outcome: __, recording: ___, ...line } = gradeStrangerRun(run({ wrongPresses: [wrongPress] }));
    const words = report(line);
    assert.match(rowOf(words), /\| completed \| clean \| 1 wrong press; not recorded whether anybody watched \|/);
    assert.match(words, /What was seen:\*\* hesitations not known · 1 wrong presses · misread sentences not known/);
  });
});
