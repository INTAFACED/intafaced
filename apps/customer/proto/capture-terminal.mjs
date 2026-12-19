import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const OUT = resolve(process.env.CAPTURE_OUT ?? '/tmp/c-terminal-captures');
const SERVER_DIR = resolve(process.env.SERVER_DIR ?? '');
const PORT = Number(process.env.CAPTURE_PORT ?? 47333);
const BASE_URL = `http://127.0.0.1:${PORT}`;

mkdirSync(OUT, { recursive: true });

async function waitForServer(url) {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not respond at ${url}`);
}

function startServer() {
  if (SERVER_DIR && existsSync(join(SERVER_DIR, 'serve.mjs'))) {
    const child = spawn(process.execPath, [join(SERVER_DIR, 'serve.mjs')], {
      env: { ...process.env, PORT: String(PORT) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return child;
  }
  const customerDir = resolve(new URL('..', import.meta.url).pathname);
  const child = spawn('npx', ['vite', '--config', 'proto/demo.vite.config.ts', '--port', String(PORT), '--host', '127.0.0.1'], {
    cwd: customerDir,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return child;
}

async function waitAppReady(page) {
  await page.waitForSelector('[data-testid="term-root"]', { timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
}

async function measureBar(browser, width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();

  // 1. Pro Desk default trading state
  await page.goto(`${BASE_URL}/trade/futures`, { waitUntil: 'networkidle' });
  await waitAppReady(page);

  const desk = await page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
        bottom: Math.round(r.bottom),
        right: Math.round(r.right),
      };
    };
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const topbar = rect('[data-testid="term-topbar"]');
    const mktStrip = rect('[data-testid="term-market-strip"]');
    const keybar = rect('[data-testid="term-keybar"]');
    const chartCanvas = rect('.term-chart-host');
    const bookCol = rect('[data-testid="term-book-col"]');
    const orderForm = rect('[data-testid="term-order-form"]');
    const ticketBody = document.querySelector('.term-ticket-body');
    const orderFormNoInnerScroll = ticketBody ? ticketBody.scrollHeight <= ticketBody.clientHeight + 1 : false;

    // Count fully visible asks and bids inside their containers
    const countVisible = (containerSel, rowSel) => {
      const box = document.querySelector(containerSel)?.getBoundingClientRect();
      if (!box) return 0;
      let c = 0;
      for (const el of document.querySelectorAll(rowSel)) {
        const r = el.getBoundingClientRect();
        if (r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.height > 0) c += 1;
      }
      return c;
    };
    const asksVisible = countVisible('[data-testid="term-book-asks"]', '[data-testid="term-book-asks"] .term-book-row');
    const bidsVisible = countVisible('[data-testid="term-book-bids"]', '[data-testid="term-book-bids"] .term-book-row');

    const posWrap = document.querySelector('[data-testid="term-blotter-pane"] .term-table-wrap')?.getBoundingClientRect();
    let positionsVisible = 0;
    let positionWrapped = false;
    let positionRowHeight = 0;
    for (const tr of document.querySelectorAll('[data-testid="term-positions-table"] tbody tr')) {
      const r = tr.getBoundingClientRect();
      positionRowHeight = Math.round(r.height);
      if (r.height > 30) positionWrapped = true;
      if (posWrap && r.top >= posWrap.top - 1 && r.bottom <= posWrap.bottom + 1 && r.bottom <= vh) positionsVisible += 1;
    }

    const firstBookRow = document.querySelector('[data-testid="term-book-asks"] .term-book-row');
    const bookRowHeight = firstBookRow ? Math.round(firstBookRow.getBoundingClientRect().height) : 0;
    const bookChromeHeight =
      (document.querySelector('[data-testid="term-book-col"] .term-panel-bar')?.getBoundingClientRect().height ?? 0) +
      (document.querySelector('[data-testid="term-book-col"] .term-book-head')?.getBoundingClientRect().height ?? 0);
    const blotterChromeHeight =
      (document.querySelector('[data-testid="term-blotter-pane"] .term-panel-bar')?.getBoundingClientRect().height ?? 0) +
      (document.querySelector('[data-testid="term-positions-table"] thead')?.getBoundingClientRect().height ?? 0);

    const markFont = parseFloat(getComputedStyle(document.querySelector('[data-testid="term-mark-price"]')).fontSize);
    const bookFont = firstBookRow ? parseFloat(getComputedStyle(firstBookRow).fontSize) : 0;
    const labelFont = parseFloat(getComputedStyle(document.querySelector('[data-testid="term-positions-table"] thead th')).fontSize);
    const reviewBtn = rect('[data-testid="term-review-btn"]');

    const barNumEls = [...document.querySelectorAll('[data-bar-num]')];
    const barMarkEls = [...document.querySelectorAll('[data-bar-num="mark"]')];
    const bookPanelRect = document.querySelector('[data-bar="book"]')?.getBoundingClientRect();
    const firstAskRowRect = document.querySelector('[data-bar-row="book"][data-bar-side="ask"]')?.getBoundingClientRect();
    const bookFirstRowOffsetPx = bookPanelRect && firstAskRowRect ? Math.round(firstAskRowRect.top - bookPanelRect.top) : 999;
    const asksHalfRect = document.querySelector('[data-testid="term-book-asks"]')?.getBoundingClientRect();
    const bidsHalfRect = document.querySelector('[data-testid="term-book-bids"]')?.getBoundingClientRect();
    const clippedBookRows = [
      ...[...document.querySelectorAll('[data-bar-row="book"][data-bar-side="ask"]')].filter((el) => {
        const r = el.getBoundingClientRect();
        return asksHalfRect && (r.top < asksHalfRect.top - 1 || r.bottom > asksHalfRect.bottom + 1);
      }),
      ...[...document.querySelectorAll('[data-bar-row="book"][data-bar-side="bid"]')].filter((el) => {
        const r = el.getBoundingClientRect();
        return bidsHalfRect && (r.top < bidsHalfRect.top - 1 || r.bottom > bidsHalfRect.bottom + 1);
      }),
    ].length;
    const minDomFontPx = (() => {
      let minPx = 999;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!node.textContent || !node.textContent.trim()) continue;
        const el = node.parentElement;
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const fs = parseFloat(getComputedStyle(el).fontSize) || 999;
        if (fs < minPx) minPx = fs;
      }
      return minPx;
    })();
    const sharedBar = {
      chromeHeight: Math.round(
        [...document.querySelectorAll('[data-bar="chrome"]')].reduce((s, el) => s + el.getBoundingClientRect().height, 0),
      ),
      hasChart: Boolean(document.querySelector('[data-bar="chart"]')),
      hasBook: Boolean(document.querySelector('[data-bar="book"]')),
      bookAsks: document.querySelectorAll('[data-bar-row="book"][data-bar-side="ask"]').length,
      bookBids: document.querySelectorAll('[data-bar-row="book"][data-bar-side="bid"]').length,
      bookFirstRowOffsetPx,
      clippedBookRows,
      minDomFontPx,
      hasTicket: Boolean(document.querySelector('[data-bar="ticket"]')),
      hasPositions: Boolean(document.querySelector('[data-bar="positions"]')),
      positionRows: document.querySelectorAll('[data-bar-row="position"]').length,
      hasOrdersCount: Boolean(document.querySelector('[data-bar="orders-count"]')),
      hasMargin: Boolean(document.querySelector('[data-bar="margin"]')),
      hasHeader: Boolean(document.querySelector('[data-bar="header"]')),
      hasVenue: Boolean(document.querySelector('[data-bar="venue"]')),
      barNumCount: barNumEls.length,
      minNumFontPx: Math.min(...barNumEls.map((el) => parseFloat(getComputedStyle(el).fontSize) || 0)),
      barMarkCount: barMarkEls.length,
      minMarkFontPx: Math.min(...barMarkEls.map((el) => parseFloat(getComputedStyle(el).fontSize) || 0)),
    };

    const posCells = [...document.querySelectorAll('[data-bar-row="position"] td')];
    const posAnyTruncated = posCells.some((td) => td.scrollWidth > td.clientWidth + 1);
    const blotterRect = document.querySelector('[data-testid="term-blotter-pane"]')?.getBoundingClientRect();
    const flattenRect = document.querySelector('[data-testid="term-flatten-btn"]')?.getBoundingClientRect();
    const flattenBtnFits = Boolean(blotterRect && flattenRect && flattenRect.right <= blotterRect.right - 1);
    const ticketRect = document.querySelector('[data-bar="ticket"]')?.getBoundingClientRect();
    const ticketInputs = [...document.querySelectorAll('[data-bar="ticket"] input:not([type="checkbox"])')];
    const ticketInputsFit = Boolean(
      ticketRect && ticketInputs.length > 0 && ticketInputs.every((inp) => inp.getBoundingClientRect().right <= ticketRect.right - 2),
    );

    return {
      viewport: { vw, vh },
      fixedChromePx: (topbar?.h ?? 0) + (mktStrip?.h ?? 0) + (keybar?.h ?? 0),
      topbarH: topbar?.h ?? 0,
      mktStripH: mktStrip?.h ?? 0,
      keybarH: keybar?.h ?? 0,
      chartPlotW: chartCanvas?.w ?? 0,
      chartPlotH: chartCanvas?.h ?? 0,
      bookColW: bookCol?.w ?? 0,
      asksVisible,
      bidsVisible,
      bookRowHeight,
      bookChromeHeight: Math.round(bookChromeHeight),
      blotterChromeHeight: Math.round(blotterChromeHeight),
      positionsVisible,
      positionRowHeight,
      positionWrapped,
      posAnyTruncated,
      flattenBtnFits,
      ticketInputsFit,
      orderFormW: orderForm?.w ?? 0,
      orderFormNoInnerScroll,
      reviewBtnH: reviewBtn?.h ?? 0,
      markFontPx: markFont,
      bookFontPx: bookFont,
      labelFontPx: labelFont,
      marginHealthVisible: Boolean(rect('[data-testid="term-margin-health"]')),
      ordersCountVisible: Boolean(rect('[data-testid="term-orders-count"]')),
      venueBadgeVisible: Boolean(rect('[data-testid="term-venue-badge"]')),
      pageScrollY: document.documentElement.scrollHeight <= vh + 1,
      sharedBar,
    };
  });

  // Measure ⌘K open latency (5 samples: in-page keydown -> DOM open, and keydown -> rAF paint)
  const cmdkDomLatencies = [];
  const cmdkLatencies = [];
  for (let i = 0; i < 5; i++) {
    const sample = await page.evaluate(async () => {
      const t0 = performance.now();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }));
      const domMs = performance.now() - t0;
      await new Promise((r) => requestAnimationFrame(() => r()));
      const paintMs = performance.now() - t0;
      return { domMs: Number(domMs.toFixed(2)), paintMs: Number(paintMs.toFixed(2)) };
    });
    cmdkDomLatencies.push(sample.domMs);
    cmdkLatencies.push(sample.paintMs);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
  }
  cmdkDomLatencies.sort((a, b) => a - b);
  cmdkLatencies.sort((a, b) => a - b);

  // Test Peek/Replace + Escape state machine + F flatten review
  await page.click('[data-testid="term-size-input"]');
  await page.fill('[data-testid="term-size-input"]', '0.05');
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(150);
  await page.keyboard.type('eth');
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(350);
  const peekActive = await page.locator('[data-testid="term-peek-banner"]').isVisible();
  const draftStillBtc = (await page.locator('[data-testid="term-ticket-symbol"]').textContent())?.includes('BTC') ?? false;
  const draftSizeKept = (await page.locator('[data-testid="term-size-input"]').inputValue()) === '0.05';
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  const peekCleared = !(await page.locator('[data-testid="term-peek-banner"]').isVisible());
  const draftKeptAfterEsc = (await page.locator('[data-testid="term-size-input"]').inputValue()) === '0.05';

  // Verify docked ticket displays live plan estimates when 0.05 BTC is entered, and Review shows honest trial refusal
  const estMarginLive = (await page.locator('[data-testid="term-margin-req"]').textContent()) ?? '';
  const estLiqLive = (await page.locator('[data-testid="term-est-liq"]').textContent()) ?? '';
  const estFeeLive = (await page.locator('[data-testid="term-est-fee"]').textContent()) ?? '';
  await page.click('[data-testid="term-review-btn"]');
  await page.waitForTimeout(250);
  const perpReviewText = (await page.locator('.bx-review').textContent()) ?? '';
  const perpRefusalShown = /closes all or half of a position/i.test(perpReviewText);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  // Verify L (trial default key) opens foundation futures search hint, and F opens Close all positions review without sending
  await page.click('[data-testid="term-chart-pane"]', { position: { x: 40, y: 80 } });
  await page.waitForTimeout(100);
  await page.keyboard.press('l');
  await page.waitForTimeout(200);
  const lQueryVal =
    (await page
      .locator('.bx-in')
      .inputValue()
      .catch(() => '')) ?? '';
  const lOpenedPerpSearch = /^long btc/i.test(lQueryVal.trim());
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  await page.keyboard.press('f');
  await page.waitForTimeout(250);
  const flattenText = (await page.locator('.bx-review').textContent()) ?? '';
  const fOpenedReview = await page.locator('.bx-review').isVisible();
  const fIsFlattenAll = /Close all \d+ position/i.test(flattenText);
  const fHasSafetyLine = /each order can only shrink a position/i.test(flattenText);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  // 2. Markets screener
  await page.goto(`${BASE_URL}/trade`, { waitUntil: 'networkidle' });
  await waitAppReady(page);
  const markets = await page.evaluate(() => {
    const vh = window.innerHeight;
    const rows = [...document.querySelectorAll('[data-testid="term-markets-table"] tbody tr')];
    const firstY = rows[0] ? Math.round(rows[0].getBoundingClientRect().top) : 9999;
    const rowH = rows[0] ? Math.round(rows[0].getBoundingClientRect().height) : 0;
    const keybarTop = document.querySelector('[data-testid="term-keybar"]')?.getBoundingClientRect().top ?? vh;
    const visibleRows = rows.filter((tr) => {
      const r = tr.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= keybarTop + 1;
    }).length;
    return {
      totalRows: rows.length,
      visibleRows,
      firstRowY: firstY,
      rowHeight: rowH,
      barMarketRows: document.querySelectorAll('[data-bar-row="markets"]').length,
    };
  });

  // 3. Home risk overview
  await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' });
  await waitAppReady(page);
  const home = await page.evaluate(() => {
    const firstPos = document.querySelector('[data-bar-row="home-position"]');
    return {
      firstPosY: firstPos ? Math.round(firstPos.getBoundingClientRect().top) : 9999,
      barHomePositionRows: document.querySelectorAll('[data-bar-row="home-position"]').length,
    };
  });

  // 4. Money
  await page.goto(`${BASE_URL}/money`, { waitUntil: 'networkidle' });
  await waitAppReady(page);
  const money = await page.evaluate(() => {
    const firstBal = document.querySelector('[data-bar-row="money-account"]');
    return {
      firstAccountY: firstBal ? Math.round(firstBal.getBoundingClientRect().top) : 9999,
      barMoneyAccountRows: document.querySelectorAll('[data-bar-row="money-account"]').length,
    };
  });

  await ctx.close();
  return {
    desk,
    cmdkDomMedianMs: cmdkDomLatencies[Math.floor(cmdkDomLatencies.length / 2)],
    cmdkDomSamplesMs: cmdkDomLatencies,
    cmdkMedianMs: cmdkLatencies[Math.floor(cmdkLatencies.length / 2)],
    cmdkSamplesMs: cmdkLatencies,
    interactions: {
      peekActive,
      draftStillBtc,
      draftSizeKept,
      peekCleared,
      draftKeptAfterEsc,
      estMarginLive,
      estLiqLive,
      estFeeLive,
      perpRefusalShown,
      lOpenedPerpSearch,
      fOpenedReview,
      fIsFlattenAll,
      fHasSafetyLine,
    },
    markets,
    home,
    money,
  };
}

async function captureScreenshots(browser, width, height) {
  const tag = `${width}x${height}`;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();

  // 1. Pro Desk (Pure Titanium)
  await page.goto(`${BASE_URL}/trade/futures`, { waitUntil: 'networkidle' });
  await waitAppReady(page);
  await page.screenshot({ path: join(OUT, `${tag}-01-pro-desk.png`) });

  // 2. Markets screener
  await page.goto(`${BASE_URL}/trade`, { waitUntil: 'networkidle' });
  await waitAppReady(page);
  await page.screenshot({ path: join(OUT, `${tag}-02-markets.png`) });

  // 3. Coin page (BTC)
  await page.goto(`${BASE_URL}/coin/BTC`, { waitUntil: 'networkidle' });
  await waitAppReady(page);
  await page.screenshot({ path: join(OUT, `${tag}-03-coin-btc.png`) });

  // 4. Home (Risk overview + Money summary)
  await page.goto(`${BASE_URL}/home`, { waitUntil: 'networkidle' });
  await waitAppReady(page);
  await page.screenshot({ path: join(OUT, `${tag}-04-home.png`) });

  // 5. Command Box + Action Menu open (on Pro Desk)
  await page.goto(`${BASE_URL}/trade/futures`, { waitUntil: 'networkidle' });
  await waitAppReady(page);
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(200);
  await page.keyboard.type('eth');
  await page.waitForTimeout(250);
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, `${tag}-05-cmdk-action-menu.png`) });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // 6. Curated dark background active (Alpine Dusk — clear twilight landscape in frame, gutters, panel headers & chrome; solid obsidian behind ticking numbers)
  await page.click('[data-testid="term-appearance-btn"]');
  await page.waitForTimeout(250);
  await page.click('[data-look-id="alpine-dusk"]');
  await page.waitForTimeout(550);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const bgCheck = await page.evaluate(() => {
    const posAnyTruncated = [...document.querySelectorAll('[data-bar-row="position"] td')].some(
      (td) => td.scrollWidth > td.clientWidth + 1,
    );
    const blotterRect = document.querySelector('[data-testid="term-blotter-pane"]')?.getBoundingClientRect();
    const flattenRect = document.querySelector('[data-testid="term-flatten-btn"]')?.getBoundingClientRect();
    const flattenBtnFits = Boolean(blotterRect && flattenRect && flattenRect.right <= blotterRect.right - 1);
    const ticketRect = document.querySelector('[data-bar="ticket"]')?.getBoundingClientRect();
    const ticketInputsFit = Boolean(
      ticketRect &&
      [...document.querySelectorAll('[data-bar="ticket"] input:not([type="checkbox"])')].every(
        (inp) => inp.getBoundingClientRect().right <= ticketRect.right - 2,
      ),
    );
    return { posAnyTruncated, flattenBtnFits, ticketInputsFit };
  });
  console.log(`[capture] Background geometry check at ${width}x${height}:`, JSON.stringify(bgCheck));
  await page.screenshot({ path: join(OUT, `${tag}-06-background.png`) });

  await ctx.close();
}

async function recordWalkthrough(browser, width, height) {
  const tag = `${width}x${height}`;
  const rawDir = join(OUT, `raw-video-${tag}`);
  rmSync(rawDir, { recursive: true, force: true });
  mkdirSync(rawDir, { recursive: true });

  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1,
    recordVideo: { dir: rawDir, size: { width, height } },
  });
  const page = await ctx.newPage();

  // Start at Pro Desk (ETH-PERP so ⌘K -> open BTC shows a real market switch!)
  await page.goto(`${BASE_URL}/trade/futures?symbol=ETH-PERP`, { waitUntil: 'networkidle' });
  await waitAppReady(page);
  await page.waitForTimeout(1800);

  // Step 1: ⌘K, then open BTC
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(700);
  await page.keyboard.type('btc', { delay: 120 });
  await page.waitForTimeout(750);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1600);

  // Step 2: Start a BTC order of 0.05 (ticket populates plan estimates live!)
  await page.click('[data-testid="term-size-input"]');
  await page.waitForTimeout(350);
  await page.keyboard.type('0.05', { delay: 120 });
  await page.waitForTimeout(1400);

  // Step 2b: Open Perp Order Review to show estimates + honest trial refusal, then Escape back to untouched draft
  await page.click('[data-testid="term-review-btn"]');
  await page.waitForTimeout(2400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900);

  // Step 3: Peek ETH from the box
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(700);
  await page.keyboard.type('eth', { delay: 120 });
  await page.waitForTimeout(750);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2200);

  // Step 4: Escape back to the untouched draft
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);

  // Step 5: Open the ETH position's action menu
  await page.click('[data-pos-more="ETH-PERP"]');
  await page.waitForTimeout(1400);

  // Step 6: Close half through the review host and cancel there
  await page.locator('.bx-menu [role="menuitem"]', { hasText: /Close half/i }).click();
  await page.waitForTimeout(2200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);

  // Step 6b: Press F (trial default key) to open "Close all positions" review and cancel with Escape (NEVER sent!)
  await page.click('[data-testid="term-chart-pane"]', { position: { x: 40, y: 80 } });
  await page.waitForTimeout(200);
  await page.keyboard.press('f');
  await page.waitForTimeout(2000);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900);

  // Step 7: Switch the background + show desk breathing + measure frame timing with glass & background active!
  await page.click('[data-testid="term-appearance-btn"]');
  await page.waitForTimeout(700);
  await page.click('[data-look-id="alpine-dusk"]');
  await page.waitForTimeout(1100);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1600);
  await page.click('[data-testid="term-appearance-btn"]');
  await page.waitForTimeout(500);

  // Measure real rAF frame timing for 4 seconds with glass popover + background + live ticking active
  const frameStats = await page.evaluate(async () => {
    const deltas = [];
    let last = performance.now();
    await new Promise((resolve) => {
      const start = last;
      const step = (now) => {
        deltas.push(now - last);
        last = now;
        if (now - start >= 4000) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    const sorted = [...deltas].sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    const median = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
    const dropped = deltas.filter((d) => d > 25).length;
    return {
      frames: deltas.length,
      medianMs: Number(median.toFixed(2)),
      p95Ms: Number(p95.toFixed(2)),
      maxMs: Number((sorted.at(-1) ?? 0).toFixed(2)),
      droppedFrames: dropped,
    };
  });

  await page.keyboard.press('Escape');
  await page.waitForTimeout(1600);

  const video = page.video();
  await ctx.close();
  const webmPath = await video.path();
  const mp4Path = join(OUT, `recording-${tag}.mp4`);
  const outWebmPath = join(OUT, `recording-${tag}.webm`);
  try {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i',
        webmPath,
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        mp4Path,
      ],
      { stdio: 'pipe' },
    );
  } catch {
    renameSync(webmPath, outWebmPath);
  }
  rmSync(rawDir, { recursive: true, force: true });
  return { mp4Path, outWebmPath, frameStats };
}

async function main() {
  const server = startServer();
  try {
    await waitForServer(`${BASE_URL}/trade/futures`);
    const browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader'],
    });
    try {
      console.log('[capture] Measuring bar at 1280x720...');
      const bar1280 = await measureBar(browser, 1280, 720);
      console.log('[capture] Measuring bar at 1440x900...');
      const bar1440 = await measureBar(browser, 1440, 900);

      console.log('[capture] Taking DPR=2 screenshots at 1280x720...');
      await captureScreenshots(browser, 1280, 720);
      console.log('[capture] Taking DPR=2 screenshots at 1440x900...');
      await captureScreenshots(browser, 1440, 900);

      console.log('[capture] Recording 1280x720 walkthrough...');
      const rec1280 = await recordWalkthrough(browser, 1280, 720);
      console.log('[capture] Recording 1440x900 walkthrough...');
      const rec1440 = await recordWalkthrough(browser, 1440, 900);

      const summary = {
        capturedAt: new Date().toISOString(),
        bar1280,
        bar1440,
        frameTiming1280: rec1280.frameStats,
        frameTiming1440: rec1440.frameStats,
      };
      writeFileSync(join(OUT, 'metrics.json'), JSON.stringify(summary, null, 2));
      console.log('[capture] DONE:', JSON.stringify(summary, null, 2));
    } finally {
      await browser.close();
    }
  } finally {
    server.kill('SIGTERM');
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
