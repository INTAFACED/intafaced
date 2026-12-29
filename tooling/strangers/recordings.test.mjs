// What the replay says when the app has moved on since a recording was made.
//
// The whole tool runs here, in a real browser, on a small page that has the shapes that once fooled it: a menu with the
// role of a combobox beside a field with another name (run 52054544619: "100" went into the menu "Size in", no order was
// ever sent, and the app was blamed five steps later), a price that has moved on, and a field that keeps nothing.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gradeStrangerRun, renderScoreboardMarkdown, summarizeScoreboard } from './scoreboard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// `window.presses` keeps every press and every key, and tells the server, so that a test can see what really happened.
const PAGE = `<!doctype html><html data-money-mode="test"><meta charset="utf-8"><title>TEST</title>
<style>body{margin:0;padding:20px;font:16px sans-serif}button,input{height:32px}</style>
<main>
  <label>How much can you lose? <input id="loss"></label>
  <button type="button" role="combobox" aria-label="Size in" aria-expanded="false">USDC</button>
  <label>Amount <input id="amount"></label>
  <label>Keeps nothing <input id="nothing" oninput="this.value=''"></label>
  <button type="button" id="start" onclick="setTimeout(() => { go.disabled = false; go.innerHTML += ' <kbd>Enter</kbd>'; hold.ariaDisabled = null }, 4000)">Start</button>
  <button type="button" id="go" disabled>Go on</button>
  <button type="button" id="hold" aria-disabled="true">Hold to close</button>
  <button type="button" id="off" disabled>Stays off</button>
  <button type="button" id="other" style="position:absolute;left:300px;top:300px;width:200px">51,234</button>
</main>
<script>
  const tell = (what) => fetch('/did?' + new URLSearchParams({ what }));
  addEventListener('click', ({ target }) => { const el = target.closest('button') ?? target; tell('pressed ' + (el.id || el.getAttribute('aria-label') || el.tagName)); }, true);
  // As in the app: a hand that came down while it was off holds nothing.
  hold.onpointerdown = () => { if (!hold.ariaDisabled) setTimeout(() => { hold.remove(); tell('held') }, 650) };
  addEventListener('input', (e) => tell('typed into ' + e.target.id), true);
</script></html>`;

const NEWCOMERS = {
  'field-gone': [{ action: 'type', intoText: 'Loss limit', clear: true, text: '100' }],
  'menu-alike': [{ action: 'type', intoText: 'Size', clear: true, text: '100' }],
  'empty-field': [{ action: 'type', intoText: 'Keeps nothing', clear: true, text: '100' }],
  'price-gone': [{ action: 'click_text', text: '48,486', index: 0, fallbackXY: { x: 400, y: 316 } }],
  'by-place': [{ action: 'click_xy', x: 400, y: 316 }],
  'wakes-late': [
    { action: 'click_text', text: 'Start' },
    { action: 'click_text', text: 'Go on' },
  ],
  'holds-late': [
    { action: 'click_text', text: 'Start' },
    { action: 'hold_text', text: 'Hold to close', durationMs: 800 },
  ],
  'stays-off': [{ action: 'press', keyName: 'Enter', once: 'Stays off' }],
  'still-right': [{ action: 'type', intoText: 'Amount', clear: true, text: '100' }],
};
const LAST = { action: 'type', intoText: 'Amount', clear: true, text: '7' };

/** The step in question, and one after it that only a newcomer who goes on reaches. */
const tapeOf = (slug, id) => ({
  version: 1,
  strangerId: id,
  slug,
  entryMode: 'signup',
  goal: 'TEST',
  profile: { width: 900, height: 600, deviceScaleFactor: 1, locale: 'en-US' },
  steps: [...NEWCOMERS[slug], LAST].map((step, i) => ({ step: i + 1, stage: 'tradeWithStop', ...step })),
});

describe('a recording that is out of date', () => {
  const runs = new Map();
  const did = [];
  let dir;

  before(
    async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'strangers-recordings-'));
      const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        if (url.pathname === '/did') did.push(url.searchParams.get('what'));
        if (url.pathname === '/venue') {
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ venue: { id: 'intafaced-practice' } }));
        }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(url.pathname === '/' ? PAGE : '');
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const site = `http://127.0.0.1:${server.address().port}`;
      fs.writeFileSync(
        path.join(dir, 'win-stack-ready.json'),
        JSON.stringify({ customerUrl: site, venueUrl: site, outboxPath: path.join(dir, 'none.log') }),
      );
      const tapes = path.join(dir, 'tapes');
      fs.mkdirSync(tapes);
      Object.keys(NEWCOMERS).forEach((slug, i) => fs.writeFileSync(path.join(tapes, `${i}.json`), JSON.stringify(tapeOf(slug, i + 1))));
      try {
        const child = spawn(process.execPath, [path.join(HERE, 'windows-replay.mjs'), tapes, path.join(dir, 'out'), '1/1', '9'], {
          cwd: path.resolve(HERE, '..', '..'),
          env: { ...process.env, LOCAL_STACK_STATE: dir, WINDOWS_CHROME_CHANNEL: process.env.WINDOWS_CHROME_CHANNEL ?? 'chrome' },
        });
        let said = '';
        child.stdout.on('data', (d) => (said += d));
        child.stderr.on('data', (d) => (said += d));
        const code = await new Promise((resolve) => child.once('exit', resolve));
        assert.equal(code, 0, said.slice(-2000));
      } finally {
        server.close();
      }
      const board = JSON.parse(fs.readFileSync(path.join(dir, 'out', 'windows-results.json'), 'utf8'));
      for (const run of board.runs) runs.set(run.persona, run);
    },
    { timeout: 150_000 },
  );
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const stopsAtOne = (slug, words) => {
    const run = runs.get(slug);
    assert.equal(run.outcome, 'recording out of date');
    assert.equal(run.cleanPass, false);
    assert.equal(run.recording.findings.length, 1, 'the newcomer stops at that step');
    assert.match(run.recording.findings[0], /^recording out of date at step 1: /);
    assert.match(run.recording.findings[0], words);
    assert.deepEqual(run.windows.replayDivergences, [], 'nothing is said against the app');
  };

  it('a field that is gone: it says so at that step, with the fields that are there', () => {
    stopsAtOne(
      'field-gone',
      /no field "Loss limit" that takes text, so nothing was typed; the fields here: "How much can you lose\?", "Amount"/,
    );
  });

  it('a menu with a similar name is never typed into', () => {
    assert.ok(!did.includes('pressed Size in'), `the menu was pressed: ${did.join(', ')}`);
    stopsAtOne('menu-alike', /no field "Size" that takes text, so nothing was typed/);
  });

  it('a field that is empty after typing is reported at that step, against the app', () => {
    const run = runs.get('empty-field');
    assert.equal(run.outcome, 'app failed');
    assert.deepEqual(run.windows.replayDivergences, ['the app failed at step 1: typed into "Keeps nothing", but it is empty afterwards']);
  });

  it('a price that is gone is reported, and nothing else is pressed in its place', () => {
    // The one press of that button comes from the recording that has only a place.
    assert.equal(did.filter((what) => what === 'pressed other').length, 1, did.join(', '));
    stopsAtOne('price-gone', /no "48,486" to press; what can be pressed here: .*"51,234"/);
  });

  it('a press by its place on the screen is a finding, and the newcomer goes on', () => {
    const run = runs.get('by-place');
    assert.deepEqual(run.recording.findings, [
      'recording out of date at step 1: pressed by its place on the screen (400, 316), not by a name',
    ]);
    assert.equal(run.recording.stoppedAt, null);
    assert.equal(run.cleanPass, false);
  });

  // "Confirm buy BTC" becomes "Confirm buy BTC Enter" when it wakes: run 52061023708 waited 30 seconds for the old name.
  it('a button that wakes under another name while it is waited for is pressed', () => {
    const run = runs.get('wakes-late');
    assert.deepEqual([run.recording.findings, run.windows.replayDivergences], [[], []]);
    assert.equal(did.filter((what) => what === 'pressed go').length, 1, did.join(', '));
  });

  // Run 52063243721: the review wasn't read yet, the hand came down too soon, and a trade that was never closed was put on the app.
  it('a button that has to be held is held once it is on', () => {
    const run = runs.get('holds-late');
    assert.deepEqual([run.recording.findings, run.windows.replayDivergences], [[], []]);
    assert.equal(did.filter((what) => what === 'held').length, 1, did.join(', '));
  });

  it('a button that is there and stays switched off is said against the app', () => {
    const run = runs.get('stays-off');
    assert.equal(run.outcome, 'app failed');
    assert.deepEqual(run.windows.replayDivergences, ['the app failed at step 1: "Stays off" is there but stays switched off']);
  });

  it('a recording that still fits has no finding', () => {
    const run = runs.get('still-right');
    assert.deepEqual([run.recording.findings, run.windows.replayDivergences], [[], []]);
  });

  it('a replay says that nobody watched it, and takes off exactly the pauses it made', () => {
    const paused = (slug) => {
      const [{ by, time }, ...more] = runs.get(slug).walks;
      assert.deepEqual([by, more], ['replay', []]);
      assert.equal(time.pauseMs + time.syncMs + time.appMs + time.unknownMs, time.elapsedMs);
      assert.ok(time.syncMs > 0, 'the wait for a quiet network was measured');
      return time.pauseMs;
    };
    assert.equal(paused('still-right'), 700 + 2 * 800);
    assert.equal(paused('holds-late'), 700 + 3 * 800 + 800, 'and the 800ms the button is held');
    assert.equal(paused('field-gone'), 700 + 800, 'it stopped at its first step');
  });
});

describe('the scoreboard', () => {
  const run = (id, more = {}) =>
    gradeStrangerRun({
      id,
      persona: `newcomer-${id}`,
      stages: Object.fromEntries(['signIn', 'tradeWithStop', 'closeTrade', 'withdraw'].map((name) => [name, { ok: true }])),
      invariants: {
        amountChecks: [{ label: 'withdrawal', shown: '12', expected: '12' }],
        entryOrderCount: 1,
        moneyMode: 'test',
        venueId: 'intafaced-practice',
        contactedHosts: ['localhost:3210'],
      },
      ...more,
    });
  const undone = { signIn: { ok: true }, tradeWithStop: { ok: false }, closeTrade: { ok: false }, withdraw: { ok: false } };
  const outdated = { findings: ['recording out of date at step 7: no "Review" to press'], stoppedAt: 7 };

  it('counts "recording out of date" and "the app failed" apart, and neither as clean', () => {
    const board = summarizeScoreboard([
      run(1),
      run(2, { recording: outdated, stages: undone }),
      run(3, { stages: undone }),
      run(4, { recording: { findings: ['recording out of date at step 3: pressed by its place'], stoppedAt: null } }),
    ]);
    assert.equal(board.totals.cleanPass, 1);
    assert.equal(board.totals.recordingOutOfDate, 2);
    assert.equal(board.totals.appFailed, 1);
    const words = renderScoreboardMarkdown(board);
    assert.match(words, /Recording out of date[^\n]*2 \/ 4/);
    assert.match(words, /The app failed:\*\* 1 \/ 4/);
  });

  it('never lets an outdated recording hide a broken rule', () => {
    const graded = run(5, {
      recording: outdated,
      stages: undone,
      invariants: {
        amountChecks: [{ label: 'withdrawal', shown: '12', expected: '12' }],
        entryOrderCount: 2,
        moneyMode: 'test',
        venueId: 'intafaced-practice',
        contactedHosts: [],
      },
    });
    assert.equal(graded.outcome, 'app failed');
  });
});
