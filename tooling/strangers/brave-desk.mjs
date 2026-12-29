// Run beside the normal Chrome measurements. Never add a Brave result to the Chrome scoreboard.
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.waitForFunction(() => !!document.querySelector('.plot .ohlc b')?.textContent?.match(/[0-9]/));
    for (const label of ['Scan', 'Portfolio', 'Execution', 'Pro desk']) {
      const at = Date.now();
      await page.locator('.topbar').getByRole('button', { name: label, exact: true }).first().click();
      console.log('[Brave] pressed', width, label, 'current', await active.getAttribute('aria-label'));
      await page.waitForFunction((name) => document.querySelector('.topbar .active')?.ariaLabel === name, label);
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

export async function checkBrave(chromium, ready, files, replay) {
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
      if (!result.cleanOnRealWindows) failures.push(tape.slug);
    }
    assert.deepEqual(failures, []);
  } finally {
    await browser.close();
  }
}
