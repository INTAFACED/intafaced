// Run beside the normal Chrome measurements. Never add a Brave result to the Chrome scoreboard.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { parseMoneyUnits } from './money-units.mjs';
import path from 'node:path';

// These recordings predate the Welcome tour. Take its visible Skip action, then replay the original actions and assertions verbatim.
async function enter(page) {
  const tour = page.getByRole('dialog', { name: 'A short look around' });
  const skip = tour.locator('section:not([inert])').getByRole('button', { name: 'Skip', exact: true });
  if (await tour.isVisible()) {
    await skip.click();
    await tour.waitFor({ state: 'hidden' });
    console.log('[Brave] Welcome skipped');
  }
}

async function desk(browser, url, width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  try {
    const errors = [];
    page.on('pageerror', () => errors.push('page error'));
    await page.addInitScript(() => {
      const activity = [];
      window.deskEvents = activity;
      for (const event of ['pointerdown', 'pointerup', 'click'])
        document.addEventListener(
          event,
          (e) => {
            const button = e.target.closest?.('.topbar button');
            activity.push([event, button?.ariaLabel || e.target.tagName, Math.round(performance.now())]);
          },
          true,
        );
      let active;
      new MutationObserver(() => {
        const now = document.querySelector('.topbar .active')?.ariaLabel;
        if (active !== now) activity.push(['changed', (active = now), Math.round(performance.now())]);
      }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed'] });
    });
    const start = Date.now();
    await page.goto(url + '/trade/futures?from=film&layout=pro&place=positions', { waitUntil: 'domcontentloaded' });
    const active = page.locator('.topbar .active').first();
    await page.locator('.plot .ohlc b').first().waitFor();
    assert.equal(await active.getAttribute('aria-label'), 'Pro desk');
    const panels = await page.locator('[data-box]').count();
    console.log('[Brave]', width, height, 'first chart ms', Date.now() - start, 'panels', panels);
    if (width === 5120) {
      await page.locator('.largeTrades, .byPrice').first().waitFor();
      assert.ok(await page.locator('.largeTrades').count());
      assert.ok(await page.locator('.byPrice').count());
    }
    await page.waitForFunction(() => !!document.querySelector('#root')?.childElementCount && !document.getElementById('desk-frame'));
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.waitForFunction(() => !!document.querySelector('.plot .ohlc b')?.textContent?.match(/[0-9]/));
    for (const label of ['Scan', 'Portfolio', 'Execution', 'Pro desk']) {
      const at = Date.now();
      await page.locator('.topbar').getByRole('button', { name: label, exact: true }).first().click();
      console.log('[Brave] pressed', width, label, 'current', await active.getAttribute('aria-label'));
      try {
        await page.waitForFunction((name) => document.querySelector('.topbar .active')?.ariaLabel === name, label);
      } catch (err) {
        console.log('[Brave] first press sequence', JSON.stringify(await page.evaluate(() => window.deskEvents.slice(-16))));
        throw err;
      }
      console.log('[Brave]', width, label, 'ms', Date.now() - at);
    }
    const at = Date.now();
    await page.keyboard.press('Control+k');
    await page.waitForFunction(() => document.activeElement?.placeholder?.includes('Search'));
    console.log('[Brave]', width, 'Ctrl+K ms', Date.now() - at);
    await page.keyboard.press('Escape');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.plot .ohlc b').first().waitFor();
    assert.equal(await active.getAttribute('aria-label'), 'Pro desk');
    assert.equal(await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth)), 0);
    assert.equal(errors.length, 0);
    console.log('[Brave]', width, 'reload passed');
  } finally {
    await page.close();
  }
}

async function roundTrip(browser, ready, setup, shard) {
  const f = await import('../../apps/customer/tests/real-app/next-front.mjs');
  const profile = { width: shard === 1 ? 1920 : 5120, height: shard === 1 ? 953 : 1290, deviceScaleFactor: 1, locale: 'en-US' };
  const person = {
    email: 'desk-' + randomBytes(8).toString('hex') + '@local-test.invalid',
    password: 'TEST-' + randomBytes(12).toString('base64url') + '-9a',
    fullName: 'TEST Windows Replay',
    dob: '14061992',
  };
  let stage = 'register';
  try {
    await setup(browser, ready.customerUrl, ready.venueUrl, ready.outboxPath, profile, person, async (page, ask) => {
      stage = 'funded';
      const dollars = async () => parseMoneyUnits((await ask('/balances')).find((row) => row.asset.startsWith('USDC')).free);
      assert.ok((await dollars()) > 0n);
      stage = 'Pro';
      await page.goto(ready.customerUrl + '/trade/futures?from=film&layout=pro&place=positions');
      await f.expectFront(page, 'next');
      const form = page.getByRole('form', { name: /^Order for BTC/ }).first();
      stage = 'trading permission';
      await form.getByRole('button', { name: /^Allow trading/ }).click();
      await form.getByRole('button', { name: /^(Allow|Allowing|Waiting)/ }).waitFor({ state: 'hidden' });
      stage = 'size';
      await f.sizeIn(form, 'quote');
      await form.getByRole('textbox', { name: 'Size', exact: true }).fill('1000');
      const submit = async (a) => {
        assert.ok((await f.review(a)).sends);
        await f.send(a);
        assert.equal((await f.answer(a)).result, 'accepted');
        await f.windowsAway(page);
      };
      stage = 'market order';
      await submit(f.theTrade(page));
      stage = 'reload';
      await page.reload();
      await f.expectFront(page, 'next');
      const positions = await ask('/positions'),
        orders = await ask('/open-orders');
      assert.equal(positions.length, 1);
      assert.equal(positions[0].symbol, 'BTC-PERP');
      assert.equal(orders.length, 1);
      assert.equal(orders[0].trigger.role, 'stop_loss');
      assert.equal(parseMoneyUnits(orders[0].remaining), parseMoneyUnits(positions[0].size));
      console.log('[Brave] signed in, double confirmation, single BTC position and matching stop after reload', profile.width);
      stage = 'close position';
      await submit(f.closeAll(page, 'BTC-PERP'));
      stage = 'flat';
      assert.equal((await ask('/positions')).length, 0);
      assert.equal((await ask('/open-orders')).length, 0);
      assert.ok((await dollars()) > 0n);
      console.log('[Brave] closed, no remaining position or order', profile.width);
    });
    return true;
  } catch (e) {
    console.log(
      '[Brave] round trip FAILED',
      profile.width,
      stage,
      e.name,
      e.stack?.split('\n').find((line) => line.includes('brave-desk.mjs:')),
    );
    return false;
  }
}

export async function checkBrave(chromium, ready, files, replay, setup, shard) {
  for (const url of [ready.customerUrl, ready.venueUrl]) assert.ok(['localhost', '127.0.0.1'].includes(new URL(url).hostname));
  const browser = await chromium.launch({
    executablePath: process.env.WINDOWS_BRAVE,
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
  });
  const outDir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'brave-local-'));
  const everyone = new Map();
  const failures = [];
  try {
    for (const [w, h] of [
      [1920, 953],
      [5120, 1290],
    ]) {
      try {
        await desk(browser, ready.customerUrl, w, h);
      } catch (error) {
        console.log(
          '[Brave] desk failed',
          w,
          error.name,
          error.stack?.split('\n').find((line) => line.includes('brave-desk.mjs:')),
        );
        failures.push(w);
      }
    }
    if (!(await roundTrip(browser, ready, setup, shard))) failures.push('round trip');
    // Windows machine-local test accounts only. Output contains aggregate outcomes, never user inputs.
    for (const file of files) {
      const tape = JSON.parse(fs.readFileSync(file, 'utf8'));
      const result = await replay(browser, tape, { ...ready, outDir, everyone, runUrl: null, enter });
      console.log(
        '[Brave]',
        tape.slug,
        result.outcome,
        'all stages',
        result.allStagesPassed,
        'invariants',
        result.invariants.ok,
        'layout issues',
        result.counts.windowsFaults,
        'last step',
        result.recording.stoppedAt,
      );
      if (tape.strangerId === 104) {
        console.log(
          '[Brave] keyboard diagnosis',
          JSON.stringify({
            overflow: result.windows.overflowPx,
            clipping: result.windows.clippedControls.length,
            collisions: result.windows.scrollbarCollisions.length,
            errors: result.windows.pageErrors.length,
            diverged: result.windows.replayDivergences.length,
          }),
        );
      }
      if (result.recording.stoppedAt)
        console.log(
          '[Brave]',
          tape.slug,
          'action',
          tape.steps.find((x) => x.step === result.recording.stoppedAt)?.action,
          'step',
          result.recording.stoppedAt,
        );
      if (!result.cleanOnRealWindows) failures.push(tape.slug);
    }
    assert.deepEqual(failures, []);
  } finally {
    await browser.close();
  }
}
