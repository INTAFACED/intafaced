import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as broken from './broken.mjs';
import * as pretend from './pretend.mjs';
import { QUESTIONS, sitAll } from './questions.mjs';

async function sits(t, { open }, how, without = []) {
  const folder = mkdtempSync(join(tmpdir(), 'partner-exam-test-'));
  const partner = await open(folder, how);
  t.after(async () => {
    await partner.close();
    rmSync(folder, { recursive: true, force: true });
  });
  for (const hand of without) delete partner.hands[hand];
  return sitAll(partner);
}
const numbersOf = (said, isRight) => said.flatMap((one, n) => (one.isRight === isRight ? [n + 1] : []));
/** Not for a partner that our own balance pays: what becomes of a guest's dollars. */
const ALL = QUESTIONS.flatMap((one, n) => (one.offers === 'guests' ? [] : [n + 1]));

describe('the exam for payment partners', { concurrency: 4 }, () => {
  for (const how of ['ever', 'day', 'slow'])
    test(`the pretend partner passes: ${how}`, async (t) => {
      const said = await sits(t, pretend, how);
      assert.deepEqual(numbersOf(said, true), ALL, JSON.stringify(said));
    });

  // An exam that lets one of these through proves nothing about a partner. Each has to fail at its own question, and for its own reason.
  const fails = {
    midnight: [[2, 19], /Rp 128,406 have left it for a payment of Rp 64,203/],
    again: [[1, 2, 5, 19], /Rp 195,002 have left it for a payment of Rp 97,501/],
    silence: [[3], /nobody answers, and it says “stopped”/],
    no: [[4], /after a late cancel it says “stopped”/],
    yes: [[5, 19], /have left it for a payment that was cancelled/],
    refund: [[6, 19], /Rp 80,005 came back for two parts of Rp 50,003/],
    second: [[7], /it signs one refund under two numbers that can both still go/],
    empty: [[13, 14], /it has Rp 10,000 and says yes to Rp 10,001/],
    last: [[14], /the same rupiah are set aside for both/],
    file: [[19], /the lines of .* come to/],
    twice: [[19], /its file has 2 lines for .*, not 1/],
    unasked: [[19], /-Rp 5,000 under .*, and nobody asked for that/],
    // Never less than the 68 s it takes. How much more depends on how busy this computer is.
    slow: [
      [8],
      /the slowest tenth (69|[7-9]\d|1\d\d) s or more, and after 20 s it is in doubt, so people would pay twice\. It needs (90|[12]\d0) s/,
    ],
    queue: [[8], /after 20 s it is in doubt, so people would pay twice/],
    margin: [[9], /it gives Rp 18,336 for a dollar, and the market Rp 18,522/],
    fixed: [[9], /Rp 20,000 cost 27\.8% more than at the market’s rate/],
    stranger: [[10, 14], /a stranger said that it is paid, and it believed that/],
    silentback: [[11, 12, 19], /its rupiah are back, and it says “arrived”/],
    wholeback: [[12, 14, 19], /Rp 80,008 came back of/],
    unread: [[20], /what you paid is your loss/],
    unlooked: [[21], /you look at the dollars’ own contract yourself/],
    unanswered: [[23], /it hasn’t answered this: “Whom do they ask\?”/],
    more: [[22], /is never more than the guest paid for it/],
    nameless: [ALL.filter((n) => n < 20), /doesn’t say which national number the shop has/],
  };
  assert.deepEqual(Object.keys(fails), Object.keys(broken.WAYS));
  for (const [how, [questions, why]] of Object.entries(fails))
    test(`one that ${broken.WAYS[how].about} fails`, async (t) => {
      const said = await sits(t, broken, how);
      assert.deepEqual(numbersOf(said, false), questions, JSON.stringify(said));
      assert.match(said[questions[0] - 1].why, why);
    });

  test('what couldn’t be asked is never called right', async (t) => {
    const said = await sits(t, pretend, 'ever', ['clock']);
    assert.deepEqual(
      numbersOf(said, null).filter((n) => ALL.includes(n)),
      [2, 3, 4, 5, 7],
    );
    assert.deepEqual(numbersOf(said, false), []);
  });

  test('the command ends with 0 only for one that passes', () => {
    const at = (name) => fileURLToPath(new URL(name, import.meta.url));
    const ends = (name) => spawnSync(process.execPath, [at('./exam.mjs'), at(name)], { encoding: 'utf8' });
    const [good, bad] = [ends('./pretend.mjs'), ends('./broken.mjs')];
    assert.deepEqual([good.status, bad.status], [0, 1], good.stderr + bad.stderr);
    assert.match(good.stdout, /\nPassed: 19 of 19 right/);
    assert.match(bad.stdout, /\nFailed: 17 of 19 right, 2 wrong/);
  });
});
