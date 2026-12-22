import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildJourneys, driftLine, listDrift, parseJourneys, passedSteps } from './roadmap.mjs';

const JOURNEY = [
  '# Cex-spot journeys',
  '',
  '## J-cex-spot-01: I sign up and trade',
  '- Persona: pro-trader',
  '- Tier: core',
  '- Order: 1',
  '- Starts: a visitor',
  '',
  '| # | The person does | They see | Slices | Proof today |',
  '| - | - | - | - | - |',
  '| 1 | Signs up | An account | I-kyc-compliance-06 | trade-onboarding.journey.ts (API) |',
  '| 2 | Places a limit buy | It rests | SP-order-entry-01, SP-lifecycle-history-01 | none |',
  '| 3 | Shares the order | A link | NO-SLICE | none |',
  '',
  '## J-cex-spot-02: I retry safely',
  '- Persona: pro-trader',
  '- Order: 2',
  '',
  '| # | The person does | They see | Slices | Proof today |',
  '| - | - | - | - | - |',
  '| 1 | Presses twice | One order | SP-order-entry-01 | none |',
  '',
  '## Coverage',
  '- Slices in no journey: SP-order-03: acceptance only',
].join('\n');

test('DEFERRED in brackets defers only the slices it names; the step stays live', () => {
  const text = JOURNEY.replace(
    '| 2 | Places a limit buy | It rests | SP-order-entry-01, SP-lifecycle-history-01 | none |',
    '| 2 | Places a limit buy | It rests | SP-order-entry-01 (history: SP-lifecycle-history-01, DEFERRED until launch prep) | none |',
  );
  const step = parseJourneys(text, 'cex-spot')[0].steps[1];
  assert.equal(step.deferred, undefined, 'the step is still counted');
  assert.deepEqual(step.slices, ['SP-order-entry-01']);
});

test('a test that passed only on its retry is not a pass on the scoreboard (CI review on #7363, 1fbf031)', () => {
  const report = {
    suites: [
      {
        specs: [
          { title: 'J-cex-spot-01 #1 signs up', ok: true, tests: [{ status: 'expected' }] },
          { title: 'J-cex-spot-01 #2 places a limit buy', ok: true, tests: [{ status: 'flaky' }] },
          { title: 'J-cex-spot-02 #1 presses twice', ok: true, tests: [{ status: 'expected' }, { status: 'flaky' }] },
        ],
      },
    ],
  };
  assert.deepEqual([...passedSteps(report)], ['J-cex-spot-01#1']);
});

// Catches: a step naming a slice the list lacks losing it in silence, and so counting as touching no money.
test('the list follows the words with no slice specs to read, and a slice the list lacks is refused, never dropped', () => {
  const dir = mkdtempSync(join(tmpdir(), 'roadmap-'));
  const write = (text) => writeFileSync(join(dir, 'modules/cex-spot/acceptance/journeys.md'), text);
  const known = new Set(['I-kyc-compliance-06', 'SP-order-entry-01', 'SP-lifecycle-history-01']);
  const journeysFile = join(dir, 'journeys.json');
  try {
    mkdirSync(join(dir, 'modules/cex-spot/acceptance'), { recursive: true });
    write(JOURNEY);
    const journeys = buildJourneys(dir, { known });
    assert.deepEqual(journeys[0].steps[1].slices, ['SP-order-entry-01', 'SP-lifecycle-history-01']);
    writeFileSync(journeysFile, JSON.stringify(journeys));
    assert.equal(listDrift(dir, { journeysFile, known }).behind, false);

    const without = new Set([...known].filter((id) => id !== 'SP-lifecycle-history-01'));
    assert.throws(() => buildJourneys(dir, { known: without }), /lacks what 1 step.*J-cex-spot-01 #2: SP-lifecycle-history-01/);
    const drift = listDrift(dir, { journeysFile, known: without });
    assert.equal(drift.behind, true);
    assert.match(driftLine(drift), /^roadmap: the journey list is behind the words; .*J-cex-spot-01 #2: SP-lifecycle-history-01/);

    for (const cell of ['| |', '| held by J-cex-spot-02 |']) {
      write(JOURNEY.replace('| NO-SLICE |', cell));
      assert.throws(() => buildJourneys(dir, { known }), /J-cex-spot-01 #3: no slice, and no NO-SLICE/);
    }
    write(JOURNEY.replace('| NO-SLICE |', '| NO-SLICE: held by J-cex-spot-02 |'));
    assert.deepEqual(buildJourneys(dir, { known })[0].steps[2], { n: 3, slices: [], noSlice: true, money: false });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Catches: a step that moves money losing its mark (set aside or hidden when it fails), or a page that only shows something keeping it.
test('the money mark: a step whose words move a balance, send a payment or handle an order, or confirm one; never one that only looks', () => {
  const marks = (...rows) =>
    parseJourneys(
      ['## J-x-01: T', '- Order: 1', ...rows.map(([does, sees], i) => `| ${i + 1} | ${does} | ${sees} | NO-SLICE |`)].join('\n'),
      'x',
    )[0].steps.map((st) => st.money);
  const moves = [
    ['Deposits 100 USDC', 'The balance rises by 100'],
    ['Places a limit buy', 'One open order'],
    ['Cancels the order', 'It leaves the list'],
    ['Sends it to a friend', 'One payment, read back from the chain'],
    ['Removes margin', 'Allowed down to the limit'],
  ];
  const looks = [
    ['Opens the chart', 'Candles with their age'],
    ['Saves a layout', 'It is there after a reload'],
    ['Reads the disclosure page', 'The text and its date'],
    ['Signs in on a second device', 'The same settings'],
  ];
  assert.deepEqual(marks(...moves), [true, true, true, true, true]);
  assert.deepEqual(marks(...moves.slice(0, 1), ...looks), [true, false, false, false, false]);
  const books = [
    ['The founder runs the reconciliation', 'Every figure equals its source, to the cent'],
    ['Runs the integrity check', 'The hash chain and the netting are green'],
  ];
  assert.deepEqual(marks(...books), [true, true], 'a check that the books agree is where a wrong amount shows');
  const confirm = ['Confirms', 'A refusal without the second step'];
  assert.deepEqual(marks(moves[1], confirm), [true, true], 'a bare confirm belongs to the order it confirms');
  assert.deepEqual(marks(looks[0], confirm), [false, false]);
});
