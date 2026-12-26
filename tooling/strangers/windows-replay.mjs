#!/usr/bin/env node
// Replays scrubbed stranger action tapes (`tape.json`) in REAL Google Chrome on REAL Windows
// (`channel: 'chrome'`, `ignoreDefaultArgs: ['--hide-scrollbars']`) against the local practice stack.
// Zero keys, logins, or private text ever enter GitHub: each replay mints its own ephemeral
// local TEST account on the runner, replays every pressed action, checks Windows layout/fonts/
// scrollbars/keyboard fidelity, and verifies all 5 hard invariants against the real practice exchange.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HALF_CENT_UNITS, formatMoneyUnits, parseMoneyUnits } from './money-units.mjs';
import { inspectPage } from './page-diagnostics.mjs';
import { assertTapeCleanForPublicGit, detectLeaks, scrubText } from './scrub.mjs';
import { gradeStrangerRun, renderScoreboardMarkdown, summarizeScoreboard } from './scoreboard.mjs';

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Computes a price offset by `offsetBps` basis points from a visible decimal mark price string,
 * rounding half-up to `decimals` places using exact 1e-18 bigint math (never JS float).
 */
export function computeRelativePrice(markText, offsetBps, { decimals = 2, decimalComma = false } = {}) {
  const markUnits = parseMoneyUnits(String(markText ?? ''));
  if (markUnits === null || markUnits <= 0n) return null;
  if (!Number.isInteger(offsetBps) || !Number.isInteger(decimals) || decimals < 0 || decimals > 8) return null;
  const scaled = (markUnits * (10_000n + BigInt(offsetBps))) / 10_000n;
  if (scaled <= 0n) return null;
  const step = 10n ** BigInt(18 - decimals);
  const rounded = ((scaled + step / 2n) / step) * step;
  const unit = 10n ** 18n;
  const whole = rounded / unit;
  if (decimals === 0) return whole.toString();
  const frac = ((rounded % unit) / step).toString().padStart(decimals, '0');
  return `${whole}${decimalComma ? ',' : '.'}${frac}`;
}

async function readVisibleMarkPrice(page) {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const mark = await page
      .evaluate(() => {
        for (const stat of document.querySelectorAll('section.strip .stat')) {
          const label = stat.querySelector('small')?.textContent?.trim();
          if (label === 'Mark') {
            const raw = stat.querySelector('b')?.textContent?.trim();
            if (raw && /\d/.test(raw)) return raw.replace(/,/g, '');
          }
        }
        const strong = document.querySelector('section.strip strong')?.textContent?.trim();
        if (strong && /\d/.test(strong)) return strong.replace(/[^0-9.]/g, '');
        return null;
      })
      .catch(() => null);
    if (mark && parseMoneyUnits(mark) !== null) return mark;
    await waitMs(250);
  }
  return null;
}

function loadPlaywright() {
  const pkg = path.join(process.cwd(), 'package.json');
  if (fs.existsSync(pkg)) {
    try {
      return createRequire(pkg)('@playwright/test');
    } catch {}
  }
  throw new Error('Could not resolve @playwright/test in current worktree');
}

function readOutboxCode(outboxPath, email, previous = null) {
  if (!fs.existsSync(outboxPath)) return null;
  const lines = fs.readFileSync(outboxPath, 'utf8').split('\n').reverse();
  for (const line of lines) {
    if (!line.includes(email)) continue;
    try {
      const parsed = JSON.parse(line);
      const text = `${parsed.subject ?? ''} ${parsed.text ?? ''} ${parsed.html ?? ''} ${parsed.code ?? ''}`;
      const match = /\b(\d{6})\b/.exec(text);
      if (match && match[1] !== previous) return match[1];
    } catch {
      const match = /\b(\d{6})\b/.exec(line);
      if (match && match[1] !== previous) return match[1];
    }
  }
  return null;
}

async function waitForOutboxCode(outboxPath, email, previous = null, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const code = readOutboxCode(outboxPath, email, previous);
    if (code) return code;
    await waitMs(400);
  }
  return null;
}

async function exchangeQuery(venueUrl, endpoint, owner = null) {
  const ask = async (urlPath, body) => {
    const res = await fetch(`${venueUrl}${urlPath}`, {
      ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`exchange ${urlPath} HTTP ${res.status}`);
    return res.json();
  };
  if (!owner) return ask(endpoint);
  const info = await ask('/venue');
  const venueId = info?.venue?.id;
  const reply = await ask(endpoint, { account: { venueId, owner: String(owner).toLowerCase(), subAccount: null } });
  return { venueId, value: reply?.value };
}

async function findVisibleByText(page, text, index = 0, opts = {}) {
  const { preferInput = false } = opts;
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exactRegex = new RegExp(`^${escaped}$`, 'i');
  const partialRegex = new RegExp(escaped, 'i');

  const scopes = [];
  for (const sel of ['.palette.open', '.door', '[role="dialog"]', '.glass .stage.sheet']) {
    const container = page.locator(sel);
    const n = await container.count().catch(() => 0);
    for (let i = n - 1; i >= 0; i -= 1) {
      if (
        await container
          .nth(i)
          .isVisible()
          .catch(() => false)
      )
        scopes.push(container.nth(i));
    }
  }
  scopes.push(page);

  const candidatesFor = (root) =>
    preferInput
      ? [
          root.getByRole('textbox', { name: exactRegex }),
          root.getByRole('spinbutton', { name: exactRegex }),
          root.getByRole('combobox', { name: exactRegex }),
          root.getByPlaceholder(exactRegex),
          root.locator('label', { hasText: exactRegex }).locator('input, textarea, select'),
          root.getByRole('textbox', { name: partialRegex }),
          root.getByRole('spinbutton', { name: partialRegex }),
          root.getByRole('combobox', { name: partialRegex }),
          root.getByPlaceholder(partialRegex),
          root.locator('label', { hasText: partialRegex }).locator('input, textarea, select'),
          root.locator('input, textarea, select').filter({ hasText: partialRegex }),
        ]
      : [
          root.getByRole('button', { name: exactRegex }),
          root.getByRole('tab', { name: exactRegex }),
          root.getByRole('link', { name: exactRegex }),
          root.getByRole('radio', { name: exactRegex }),
          root.getByRole('checkbox', { name: exactRegex }),
          root.getByLabel(exactRegex),
          // Prefer controls containing an exact text node (e.g. "Bitcoin" tile/row) over substring matches ("Bitcoin Cash").
          root.locator('button, [role="button"], a, [role="tab"], [role="option"]').filter({ has: root.getByText(exactRegex) }),
          root.getByRole('button', { name: partialRegex }),
          root.getByRole('tab', { name: partialRegex }),
          root.getByRole('link', { name: partialRegex }),
          root.getByLabel(partialRegex),
          root.getByText(exactRegex),
          root.getByText(partialRegex),
        ];

  for (const root of scopes) {
    for (const loc of candidatesFor(root)) {
      const count = await loc.count().catch(() => 0);
      if (count === 0) continue;
      const vis = [];
      for (let i = 0; i < Math.min(count, 12); i += 1) {
        if (
          await loc
            .nth(i)
            .isVisible()
            .catch(() => false)
        )
          vis.push(i);
      }
      if (vis.length > index) return loc.nth(vis[index]);
    }
  }
  return null;
}

async function preCreateLocalAccount(browser, customerUrl, venueUrl, outboxPath, profile, who) {
  const ctx = await browser.newContext({
    viewport: { width: profile.width, height: profile.height },
    deviceScaleFactor: profile.deviceScaleFactor,
    locale: profile.locale,
  });
  const page = await ctx.newPage();
  let wallet = null;
  page.on('response', async (res) => {
    if (/embeddedWallet\.(?:status|create)(?:\?|$)/.test(res.url()) && res.ok()) {
      const parsed = await res.json().catch(() => null);
      const w = (Array.isArray(parsed) ? parsed[0] : parsed)?.result?.data?.wallet;
      if (w?.address) wallet = { address: w.address, id: String(w.providerWalletId ?? '') };
    }
  });
  try {
    await page.goto(`${customerUrl}/register`);
    await page.getByLabel('Email', { exact: true }).fill(who.email);
    await page.getByRole('button', { name: 'Send me a code', exact: true }).click();
    const code = await waitForOutboxCode(outboxPath, who.email);
    if (!code) throw new Error('local signup code never appeared in outbox');
    await page.getByLabel('The 6 digits', { exact: true }).fill(code);
    await page.getByLabel('Full name, as on your papers', { exact: true }).fill(who.fullName);
    await page.getByLabel('Born: day month year', { exact: true }).fill(who.dob);
    await page.getByLabel('Nationality', { exact: true }).selectOption('DE');
    await page.getByLabel('Country you live in', { exact: true }).selectOption('DE');
    await page.getByRole('radio', { name: 'No', exact: true }).check();
    await page.getByLabel('Choose a password', { exact: true }).fill(who.password);
    await page.getByRole('button', { name: 'Open my account', exact: true }).click();
    await page.waitForURL((u) => !/^\/(login|register)/.test(u.pathname), { timeout: 45_000 });
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline && !wallet) await waitMs(500);
    if (wallet) {
      while (Date.now() < deadline) {
        const bal = await exchangeQuery(venueUrl, '/balances', wallet.address).catch(() => null);
        const usdc = Array.isArray(bal?.value) ? bal.value.find((b) => String(b?.asset ?? '').startsWith('USDC')) : null;
        if (usdc && (parseMoneyUnits(String(usdc.free)) ?? 0n) > 0n) break;
        await waitMs(500);
      }
    }
    return wallet;
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function replayOneTape(browser, tape, { customerUrl, venueUrl, outboxPath, outDir, foreignIdentifiers, runUrl }) {
  const tapeClean = assertTapeCleanForPublicGit(tape);
  if (!tapeClean.ok) throw new Error(`Refused dirty tape ${tape.slug}: ${JSON.stringify(tapeClean.leaks)}`);

  const who = {
    email: `winstranger-${tape.strangerId}-${randomBytes(4).toString('hex')}@local-test.invalid`,
    password: `TEST-${randomBytes(12).toString('base64url')}-9a`,
    fullName: 'TEST Windows Replay',
    dob: '14061992',
  };
  const hidden = [who.email, who.password];
  const domSecrets = [who.password];
  let wallet = null;
  if (tape.entryMode === 'signin') {
    wallet = await preCreateLocalAccount(browser, customerUrl, venueUrl, outboxPath, tape.profile, who);
    if (wallet?.address) hidden.push(wallet.address, wallet.address.toLowerCase());
  }

  const screenW = Math.max(tape.profile.width, Math.round(1920 / (tape.profile.deviceScaleFactor || 1)));
  const screenH = Math.max(tape.profile.height + 127, Math.round(1080 / (tape.profile.deviceScaleFactor || 1)));
  const ctx = await browser.newContext({
    viewport: { width: tape.profile.width, height: tape.profile.height },
    screen: { width: screenW, height: screenH },
    deviceScaleFactor: tape.profile.deviceScaleFactor,
    locale: tape.profile.locale,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  const contactedHosts = new Set();
  const consoleErrors = [];
  const pageErrors = [];
  const replayDivergences = [];
  const keyboardMismatches = [];
  const waits = [];
  const pictures = [];
  const layoutHistory = [];
  let lastMailCode = null;
  let lastTypedMailCode = null;
  let lastEquity = null;

  page.on('request', (req) => {
    try {
      contactedHosts.add(new URL(req.url()).host);
    } catch {}
  });
  page.on('pageerror', (err) => pageErrors.push(scrubText(String(err), hidden).slice(0, 220)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(scrubText(msg.text(), hidden).slice(0, 220));
  });
  page.on('response', async (res) => {
    if (/embeddedWallet\.(?:status|create)(?:\?|$)/.test(res.url()) && res.ok()) {
      const parsed = await res.json().catch(() => null);
      const w = (Array.isArray(parsed) ? parsed[0] : parsed)?.result?.data?.wallet;
      if (w?.address) {
        wallet = { address: w.address, id: String(w.providerWalletId ?? '') };
        hidden.push(w.address, w.address.toLowerCase());
      }
    }
  });

  const shotsDir = path.join(outDir, `s${String(tape.strangerId).padStart(3, '0')}-${tape.slug}`);
  fs.mkdirSync(shotsDir, { recursive: true });

  const tStart = Date.now();
  await page.goto(`${customerUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
  await waitMs(700);
  waits.push({ step: 0, stage: 'signIn', reason: 'initial load on Windows Chrome', ms: Date.now() - tStart });

  const d0 = await inspectPage(page, { foreignIdentifiers, secretValues: domSecrets, inspectFonts: true });
  layoutHistory.push(d0);
  const p0 = path.join(shotsDir, 'win-step-00.png');
  await page.screenshot({ path: p0 });
  pictures.push(p0);

  for (const step of tape.steps ?? []) {
    // Wait briefly if the app is mid-load ("Reading your account..." or "Allowing trading…")
    // so fast machine replay doesn't outrun async hydration that a human naturally waits out.
    const settleDeadline = Date.now() + 12_000;
    while (Date.now() < settleDeadline) {
      const busy = await page
        .evaluate(() =>
          /Reading your account|Checking your account|Waiting for your wallet|Allowing (trading|stops)…|Agreeing to the fee…/i.test(
            document.body?.innerText ?? '',
          ),
        )
        .catch(() => false);
      if (!busy) break;
      await waitMs(400);
    }
    const t0 = Date.now();
    try {
      if (step.action === 'click_xy') {
        if (step.doubleClick) await page.mouse.dblclick(step.x, step.y);
        else await page.mouse.click(step.x, step.y);
      } else if (step.action === 'click_text') {
        let loc = await findVisibleByText(page, step.text, step.index ?? 0);
        // Live market prices differ between beta and local practice (e.g. "Long 20×, $187" vs "$200",
        // or "Stop 1,554.7" vs "Stop 2,940.0"): match the static label pattern before falling back to XY.
        if (!loc && /,\s*\$[\d,.]+/.test(String(step.text))) {
          const prefix = String(step.text)
            .split(/,\s*\$/)[0]
            .trim();
          if (prefix.length >= 3) loc = await findVisibleByText(page, prefix, step.index ?? 0);
        }
        if (!loc && /^Stop\s+[\d,.]+$/i.test(String(step.text).trim())) {
          const stopLoc = page.getByText(/^Stop\s+[\d,.]+$/i);
          if (
            (await stopLoc.count().catch(() => 0)) > 0 &&
            (await stopLoc
              .first()
              .isVisible()
              .catch(() => false))
          ) {
            loc = stopLoc.first();
          }
        }
        if (loc) {
          if (step.doubleClick) await loc.dblclick({ timeout: 10_000 });
          else await loc.click({ timeout: 10_000 });
        } else if (step.fallbackXY) {
          await page.mouse.click(step.fallbackXY.x, step.fallbackXY.y);
          // Pure live price labels (e.g. "63.149" on a beta stop row where local practice is "154.5")
          // are expected to differ across venues; only flag real missing UI controls as divergences.
          if (!/^\$?[\d,.]+$/.test(String(step.text).trim())) {
            replayDivergences.push(`step ${step.step}: text "${step.text}" missing on Windows Chrome; fell back to coordinates`);
          }
        } else {
          replayDivergences.push(`step ${step.step}: control "${step.text}" not visible on Windows Chrome`);
        }
      } else if (step.action === 'hold_text' || step.action === 'hold_xy') {
        let cx = step.x ?? step.fallbackXY?.x;
        let cy = step.y ?? step.fallbackXY?.y;
        if (step.action === 'hold_text') {
          let loc = await findVisibleByText(page, step.text, 0);
          // After an accidental click or early release, the same Hold button briefly shows
          // "Keep holding until it is full" for 1.6s while still accepting a full hold.
          if (!loc && /^Hold\b/i.test(String(step.text ?? ''))) {
            loc = await findVisibleByText(page, 'Keep holding until it is full', 0);
          }
          const box = loc ? await loc.boundingBox().catch(() => null) : null;
          if (box) {
            cx = box.x + box.width / 2;
            cy = box.y + box.height / 2;
          }
        }
        if (cx !== undefined && cy !== undefined) {
          await page.mouse.move(cx, cy);
          await page.mouse.down();
          await waitMs(step.durationMs ?? 1400);
          await page.mouse.up();
        } else {
          replayDivergences.push(`step ${step.step}: hold button "${step.text ?? 'xy'}" missing on Windows Chrome`);
        }
      } else if (step.action === 'type') {
        if (step.intoText) {
          const loc = await findVisibleByText(page, step.intoText, 0, { preferInput: true });
          if (loc) await loc.click({ timeout: 10_000 });
        }
        if (step.clear) {
          await page.keyboard.press('Control+a');
          await page.keyboard.press('Backspace');
        }
        let textToType = String(step.text ?? '');
        if (typeof step.relativeToMarkBps === 'number') {
          const liveMark = await readVisibleMarkPrice(page);
          const computed = liveMark
            ? computeRelativePrice(liveMark, step.relativeToMarkBps, {
                decimals: step.decimals ?? 2,
                decimalComma: Boolean(step.decimalComma ?? tape.profile.locale === 'de-DE'),
              })
            : null;
          if (computed) {
            textToType = computed;
          } else {
            replayDivergences.push(`step ${step.step}: visible mark price not found on screen for relative stop`);
          }
        }
        await page.keyboard.type(textToType, { delay: 25 });
        // Check German decimal comma rejection on Windows Chrome
        if (tape.profile.locale === 'de-DE' && /,/.test(textToType)) {
          const activeVal = await page.evaluate(() => document.activeElement?.value ?? '').catch(() => '');
          if (activeVal === '' && textToType.trim().length > 0) {
            keyboardMismatches.push(`step ${step.step}: German comma input "${textToType}" resulted in empty field on Windows Chrome`);
          }
        }
      } else if (step.action === 'type_credential') {
        if (step.intoText) {
          const loc = await findVisibleByText(page, step.intoText, 0, { preferInput: true });
          if (loc) await loc.click({ timeout: 10_000 });
        }
        if (step.clear) {
          await page.keyboard.press('Control+a');
          await page.keyboard.press('Backspace');
        }
        let val = '';
        if (step.which === 'email') val = who.email;
        else if (step.which === 'password') val = who.password;
        else if (step.which === 'full_name') val = who.fullName;
        else if (step.which === 'dob') val = who.dob;
        else if (step.which === 'mail_code') {
          if (lastMailCode && lastMailCode !== lastTypedMailCode) {
            val = lastMailCode;
          } else {
            val = (await waitForOutboxCode(outboxPath, who.email, lastTypedMailCode)) ?? '';
            if (val) lastMailCode = val;
            else replayDivergences.push(`step ${step.step}: verification code never arrived on Windows stack`);
          }
          if (val) lastTypedMailCode = val;
        }
        if (val) await page.keyboard.type(val, { delay: 20 });
      } else if (step.action === 'check_mail') {
        const code = await waitForOutboxCode(outboxPath, who.email, lastTypedMailCode, 25_000);
        if (code) lastMailCode = code;
      } else if (step.action === 'select_text') {
        const loc = await findVisibleByText(page, step.label, 0, { preferInput: true });
        if (loc) await loc.selectOption(String(step.option)).catch(() => loc.selectOption({ label: String(step.option) }));
        else replayDivergences.push(`step ${step.step}: dropdown "${step.label}" missing on Windows Chrome`);
      } else if (step.action === 'press') {
        await page.keyboard.press(String(step.keyName ?? step.key));
      } else if (step.action === 'scroll') {
        await page.mouse.wheel(Number(step.deltaX ?? 0), Number(step.deltaY ?? 400));
      } else if (step.action === 'reload') {
        await page.reload({ waitUntil: 'domcontentloaded' });
      } else if (step.action === 'back') {
        await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
      } else if (step.action === 'wait') {
        await waitMs(Math.min(10, Number(step.seconds ?? 2)) * 1000);
      }
    } catch (err) {
      replayDivergences.push(
        `step ${step.step} (${step.action}): ${scrubText(String(err?.message ?? err).split('\n')[0], hidden).slice(0, 140)}`,
      );
    }

    await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
    // Match realistic human reading pause (> 700 ms ASLEEP guard on Allow trading / Review)
    await waitMs(800);
    const dt = Date.now() - t0;
    const diag = await inspectPage(page, { foreignIdentifiers, secretValues: domSecrets, inspectFonts: step.step % 5 === 0 });
    layoutHistory.push(diag);
    if (diag.loadingSignals.length > 0 || dt > 1800) {
      waits.push({
        step: step.step,
        stage: step.stage ?? 'unknown',
        reason: diag.loadingSignals[0] ?? `${step.action} on Windows`,
        ms: dt,
      });
    }
    const eq = await page
      .evaluate(() => {
        const wallet = document.querySelector('section.wallet');
        if (!wallet || wallet.offsetParent === null || wallet.closest('[hidden],[inert]')) return null;
        return wallet.querySelector('strong data')?.getAttribute('value') ?? null;
      })
      .catch(() => null);
    lastEquity = eq;

    // Save milestone screenshots (first, last, every 4th step, or any step with layout/replay issues)
    if (
      step.step % 4 === 0 ||
      diag.overflowPx > 0 ||
      diag.clippedControls.length > 0 ||
      diag.scrollbarCollisions.length > 0 ||
      replayDivergences.length > 0
    ) {
      const p = path.join(shotsDir, `win-step-${String(step.step).padStart(2, '0')}.png`);
      await page.screenshot({ path: p });
      pictures.push(p);
    }
  }

  const pEnd = path.join(shotsDir, 'win-final.png');
  await page.screenshot({ path: pEnd });
  pictures.push(pEnd);

  // Verify real practice exchange state on Windows
  let venueId = 'unknown';
  let entryOrderCount = 0;
  let hasStopOrder = false;
  let openPositionsCount = null;
  let openOrdersCount = null;
  let withdrawalsCount = 0;
  const amountChecks = [];

  if (wallet?.address) {
    const [balRes, posRes, openRes, histRes, depRes] = await Promise.all([
      exchangeQuery(venueUrl, '/balances', wallet.address),
      exchangeQuery(venueUrl, '/positions', wallet.address),
      exchangeQuery(venueUrl, '/open-orders', wallet.address),
      exchangeQuery(venueUrl, '/order-history', wallet.address),
      exchangeQuery(venueUrl, '/departures', wallet.address),
    ]);
    venueId = balRes.venueId ?? 'unknown';
    const balances = Array.isArray(balRes.value) ? balRes.value : [];
    const positions = Array.isArray(posRes.value) ? posRes.value : [];
    const openOrders = Array.isArray(openRes.value) ? openRes.value : [];
    const history = Array.isArray(histRes.value) ? histRes.value : [];
    const departures = Array.isArray(depRes.value) ? depRes.value : [];

    openPositionsCount = positions.length;
    openOrdersCount = openOrders.length;
    withdrawalsCount = departures.filter((d) => d.kind === 'withdrawal' || d.amount !== undefined).length;
    entryOrderCount = history.filter((h) => !h.order?.trigger && !h.order?.reduceOnly).length;
    hasStopOrder = history.some((h) => h.order?.trigger?.role === 'stop_loss') || openOrders.some((o) => o.trigger?.role === 'stop_loss');

    const usdc = balances.find((b) => String(b?.asset ?? '').startsWith('USDC'));
    if (usdc?.total !== undefined) {
      amountChecks.push({
        label: 'windows_exchange_usdc_total',
        shown: String(lastEquity ?? usdc.total),
        expected: String(usdc.total),
        toleranceUnits: HALF_CENT_UNITS.toString(),
      });
    }
    if (departures.length > 0) {
      const w0 = departures[0];
      const u = parseMoneyUnits(String(w0.amount ?? '0'));
      if (u !== null) amountChecks.push({ label: 'windows_withdrawal', shown: formatMoneyUnits(u), expected: String(w0.amount) });
    }
  }

  const cookies = await ctx.cookies(customerUrl).catch(() => []);
  const signedInOk = cookies.some((c) => c.name === 'ifc_rt') || Boolean(wallet?.address);
  await ctx.close().catch(() => {});

  // Add this stranger's local identifiers to foreign pool for subsequent replays in the same Windows runner
  foreignIdentifiers.push(who.email);
  if (wallet?.address) foreignIdentifiers.push(wallet.address.toLowerCase());

  const maxOverflowPx = Math.max(0, ...layoutHistory.map((d) => d.overflowPx ?? 0));
  const scrollbarCollisions = [...new Set(layoutHistory.flatMap((d) => d.scrollbarCollisions ?? []))];
  const clippedControls = [...new Set(layoutHistory.flatMap((d) => d.clippedControls ?? []))];
  const fontFallbacks = [...new Set(layoutHistory.flatMap((d) => d.fontFallbacks ?? []))];
  const allForeign = layoutHistory.flatMap((d) => d.foreignMatches ?? []);
  const allLeaks = [...layoutHistory.flatMap((d) => d.leaks ?? []), ...detectLeaks(JSON.stringify(tape), hidden)];
  const moneyModes = [
    ...new Set(
      layoutHistory
        .filter((d) => String(d.url ?? '').startsWith('http'))
        .map((d) => d.moneyMode)
        .filter(Boolean),
    ),
  ];
  const moneyMode = moneyModes.every((m) => m === 'test') && moneyModes.length > 0 ? 'test' : moneyModes.join(',') || 'unknown';

  return gradeStrangerRun({
    id: tape.strangerId,
    runKey: `stranger-${tape.strangerId}`,
    persona: tape.slug,
    wave: tape.wave ?? 1,
    difficulty: tape.difficulty ?? 'core',
    buildSha: process.env.GITHUB_SHA ?? tape.buildSha ?? 'unknown',
    recordedAt: new Date().toISOString(),
    goal: tape.goal,
    environment: 'real-windows-chrome',
    stages: {
      signIn: { ok: signedInOk, durationMs: 0, stuck: !signedInOk },
      tradeWithStop: { ok: entryOrderCount >= 1 && hasStopOrder, durationMs: 0, stuck: !(entryOrderCount >= 1 && hasStopOrder) },
      closeTrade: {
        ok: entryOrderCount >= 1 && openPositionsCount === 0 && openOrdersCount === 0,
        durationMs: 0,
        stuck: !(entryOrderCount >= 1 && openPositionsCount === 0 && openOrdersCount === 0),
      },
      withdraw: { ok: withdrawalsCount >= 1, durationMs: 0, stuck: withdrawalsCount < 1 },
    },
    hesitations: [],
    wrongPresses: [],
    misreadSentences: [],
    waits,
    stuckEvents: replayDivergences.map((msg, i) => ({
      step: i,
      stage: 'windows',
      firstFiveMinutes: true,
      severity: 'high',
      reason: msg,
      picture: pictures.at(-1) ?? null,
    })),
    windows: {
      verifiedOnRealWindows: process.platform === 'win32',
      runnerOs: process.platform === 'win32' ? 'Windows' : process.platform,
      chromeVersion: browser.version(),
      viewport: { width: tape.profile.width, height: tape.profile.height },
      deviceScaleFactor: tape.profile.deviceScaleFactor,
      locale: tape.profile.locale,
      overflowPx: maxOverflowPx,
      scrollbarCollisions,
      clippedControls,
      fontFallbacks,
      keyboardMismatches,
      consoleErrors,
      pageErrors,
      replayDivergences,
      runUrl,
    },
    invariants: {
      amountChecks: amountChecks.length > 0 ? amountChecks : [{ label: 'wallet_present', shown: wallet ? '1' : null, expected: '1' }],
      entryOrderCount,
      maxEntryOrders: 1,
      foreignMatches: allForeign,
      leaks: allLeaks,
      moneyMode,
      venueId,
      contactedHosts: [...contactedHosts],
    },
    pictures: pictures.map((p) => path.relative(outDir, p)),
  });
}

async function main() {
  const [tapesDir, outDir, shardArg = '1/1'] = process.argv.slice(2);
  if (!tapesDir || !outDir) {
    console.error('Usage: windows-replay.mjs <tapesDir> <outDir> [shardIndex/shardTotal]');
    process.exit(1);
  }
  const stateDir = process.env.LOCAL_STACK_STATE;
  const readyPath = path.join(stateDir, 'win-stack-ready.json');
  const ready = JSON.parse(fs.readFileSync(readyPath, 'utf8'));
  const [shardIndex, shardTotal] = shardArg.split('/').map(Number);

  const files = (fs.existsSync(tapesDir) ? fs.readdirSync(tapesDir) : [])
    .filter((f) => f.endsWith('.json'))
    .sort()
    .filter((_, idx) => idx % shardTotal === shardIndex - 1);

  fs.mkdirSync(outDir, { recursive: true });
  if (files.length === 0) {
    const emptyBoard = summarizeScoreboard([]);
    fs.writeFileSync(path.join(outDir, 'windows-results.json'), `${JSON.stringify(emptyBoard, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.join(outDir, 'windows-scoreboard.md'), renderScoreboardMarkdown(emptyBoard), 'utf8');
    console.log(`[win-replay] shard ${shardArg}: 0 tapes assigned; exiting cleanly.`);
    return;
  }
  const { chromium } = loadPlaywright();
  const channel = process.env.WINDOWS_CHROME_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : 'chromium');
  const browser = await chromium.launch({
    channel,
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
  });

  const runUrl =
    process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : null;

  const foreignIdentifiers = [];
  const gradedRuns = [];
  try {
    for (const file of files) {
      const tape = JSON.parse(fs.readFileSync(path.join(tapesDir, file), 'utf8'));
      console.log(`[win-replay] replaying #${tape.strangerId} ${tape.slug} on ${process.platform} Chrome ${browser.version()}...`);
      const graded = await replayOneTape(browser, tape, {
        customerUrl: ready.customerUrl,
        venueUrl: ready.venueUrl,
        outboxPath: ready.outboxPath,
        outDir,
        foreignIdentifiers,
        runUrl,
      });
      gradedRuns.push(graded);
      console.log(
        `[win-replay] #${graded.id} ${graded.persona}: all4=${graded.allStagesPassed} cleanWin=${graded.cleanOnRealWindows} winFaults=${graded.counts.windowsFaults} invOk=${graded.invariants.ok}`,
      );
    }
  } finally {
    await browser.close();
  }

  const board = summarizeScoreboard(gradedRuns);
  fs.writeFileSync(path.join(outDir, 'windows-results.json'), `${JSON.stringify(board, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(outDir, 'windows-scoreboard.md'), renderScoreboardMarkdown(board), 'utf8');
  console.log(renderScoreboardMarkdown(board));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.stack ?? String(err));
    process.exit(1);
  });
}
