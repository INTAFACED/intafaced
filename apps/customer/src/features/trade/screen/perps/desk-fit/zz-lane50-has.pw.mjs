import { test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { settled } from '../testing/link-desk.test-util.mjs';
useDemoNode();
for (const [w, h] of [[1440, 900], [5120, 1440]])
test('has ' + w, async ({ page }) => {
  test.setTimeout(900_000);
  await openDesk(page, w, h, async () => { await publishLiveFigures(page); await routeBusyAccount(page, { rounds: 400 }); await routeOwnerSignedReview(page); });
  await settled(page);
  await page.waitForTimeout(3000);
  const cdp = await page.context().newCDPSession(page);
  const events = [];
  cdp.on('Tracing.dataCollected', ({ value }) => { for (const e of value) if (e.name === 'UpdateLayoutTree' || e.name === 'TimeStamp') events.push(e); });
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'] } });
  const names = await page.evaluate(() => {
    const rules = [];
    const walk = (list, media) => { for (const r of list) { if (r instanceof CSSMediaRule && !matchMedia(r.conditionText).matches) { for (const x of [r]) { walkOff(x.cssRules); } continue; } if (r.selectorText?.includes(':has(')) rules.push([r, r.selectorText]); if (r.cssRules) walk(r.cssRules); } };
    const off = [];
    const walkOff = (list) => { for (const r of list) { if (r.selectorText?.includes(':has(')) off.push([r, r.selectorText]); if (r.cssRules) walkOff(r.cssRules); } };
    for (const s of document.styleSheets) walk(s.cssRules);
    const flush = () => { void document.documentElement.offsetHeight; void document.querySelector('.pd-blotter').offsetHeight; };
    const box = document.querySelector('.pd-blotter');
    const probe = (name) => {
      flush();
      const p = document.createElement('p');
      p.className = 'lt-note'; p.setAttribute('role', 'status');
      p.innerHTML = '<span>Reading</span> <button type="button" class="lit-button">Again</button>';
      console.timeStamp('in ' + name);
      box.append(p); flush();
      console.timeStamp('out ' + name);
      p.remove(); flush();
      console.timeStamp('end');
    };
    const all = rules.concat(off);
    probe('all'); probe('all again');
    for (const [r] of off) r.selectorText = '.x-off';
    probe('without print'); 
    for (const [r] of rules) r.selectorText = '.x-off';
    probe('none');
    const names = [];
    all.forEach(([r, text], i) => { r.selectorText = text; names.push([(r.parentRule?.selectorText ?? '') + ' { ' + text, r.style.length + '']); probe('r' + i); r.selectorText = '.x-off'; });
    for (const [r, t] of rules) r.selectorText = t;
    const high = rules.filter(([, t]) => /(:root|html|body|main|\.pd|\.pd-room|\.summit-room|\.pd-frame|\.app[a-z-]*)(\[[^\]]*\]|\.[a-z-]+|:where\([^)]*)*:(not\()?has?/.test(t));
    probe('whole again');
    for (const [r] of high) r.selectorText = '.x-off';
    probe('no high anchors');
    return { high: high.map(([, t]) => t), total: document.querySelectorAll('*').length, count: rules.length, off: off.length, names };
  });
  const done = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok));
  await cdp.send('Tracing.end');
  await done;
  events.sort((a, b) => a.ts - b.ts);
  const by = {}; let now = 'end';
  for (const e of events) {
    if (e.name === 'TimeStamp') now = e.args.data.message ?? e.args.data.name;
    else if (now !== 'end') { by[now] ??= [0, 0]; by[now][0] += e.args.elementCount ?? 0; by[now][1] += (e.dur ?? 0) / 1000; }
  }
  console.log('HAS', w, 'elements', names.total, 'rules', names.count, 'not matching media', names.off);
  console.log('HAS', w, 'high', JSON.stringify(names.high)); for (const k of ['whole again', 'no high anchors', 'all', 'all again', 'without print', 'none']) console.log('HAS', w, k, JSON.stringify([by['in ' + k], by['out ' + k]]));
  const rows = names.names.map(([text], i) => [Math.max(by['in r' + i]?.[0] ?? 0, by['out r' + i]?.[0] ?? 0), text]).sort((a, b) => b[0] - a[0]);
  for (const [n, text] of rows.slice(0, 60)) console.log('HAS', w, n, text.slice(0, 400));
});
