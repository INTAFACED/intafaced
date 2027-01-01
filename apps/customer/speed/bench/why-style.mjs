// Why a press styles so much anew: what Chrome says set it off, and which selectors cost the most. Causes only, never times.
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import { believes, livePrices, openBrowser, readRecording, replay } from '../replay.mjs';
import { press, SCREENS, SIZES } from '../screens.mjs';
const [dist, only, into] = process.argv.slice(2);
const recording = readRecording();
const size = only.split(' ')[0];
const screen = SCREENS[size].find((o) => `${size} ${o.name}` === only);
fs.mkdirSync(into, { recursive: true });
const server = await replay({ dist, recording, now: Date.now, wait: 40 });
const browser = await openBrowser(chromium, { args: believes() });
const context = await browser.newContext({
  ...SIZES[size],
  baseURL: server.origin,
  locale: 'en-US',
  timezoneId: 'UTC',
  storageState: { cookies: [], origins: [{ origin: server.origin, localStorage: [{ name: 'intafaced.next.around', value: 'seen' }] }] },
});
const page = await context.newPage();
await livePrices(page, recording, Date.now).ready;
await page.goto(screen.path, { waitUntil: 'commit' });
await page.waitForFunction(
  (w) => w.every((one) => new RegExp(one).test(document.body?.innerText ?? '')),
  screen.stands.map((o) => o.source),
  { timeout: 60000, polling: 250 },
);
await new Promise((d) => setTimeout(d, 5000));
for (const step of screen.presses) {
  await new Promise((d) => setTimeout(d, 900));
  await browser.startTracing(page, {
    categories: [
      'devtools.timeline',
      'disabled-by-default-devtools.timeline',
      'disabled-by-default-devtools.timeline.invalidationTracking',
      'disabled-by-default-blink.debug',
    ],
  });
  await press(page, step, size);
  await new Promise((d) => setTimeout(d, 600));
  const all = JSON.parse((await browser.stopTracing()).toString()).traceEvents;
  const begin = all
    .filter((e) => e.name === 'EventDispatch' && ['pointerdown', 'keydown'].includes(e.args?.data?.type))
    .sort((a, b) => a.ts - b.ts)[0];
  if (!begin) continue;
  const mine = all.filter((e) => e.pid === begin.pid && e.ts >= begin.ts - 1000).sort((a, b) => a.ts - b.ts);
  const at = (e) => Math.round((e.ts - begin.ts) / 100) / 10;
  const why = mine
    .filter((e) => /InvalidationTracking|ScheduleStyleInvalidation/.test(e.name))
    .map((e) => {
      const { nodeName, reason, extraData, selectorPart, changedAttribute, changedClass, changedPseudo, invalidationSet, subtree } =
        e.args.data;
      return [
        at(e),
        e.name.slice(0, 28),
        nodeName,
        reason,
        extraData,
        selectorPart,
        changedAttribute,
        changedClass,
        changedPseudo,
        invalidationSet,
        subtree,
      ];
    });
  const styles = mine.filter((e) => e.name === 'UpdateLayoutTree' && e.ph === 'X').map((e) => [at(e), e.dur / 1000, e.args?.elementCount]);
  const selectors = mine
    .filter((e) => e.name === 'SelectorStats')
    .map((e) => [
      at(e),
      (e.args.selector_stats?.selector_timings ?? []).sort((a, b) => b['elapsed (us)'] - a['elapsed (us)']).slice(0, 25),
    ]);
  fs.appendFileSync(
    `${into}/style.jsonl`,
    JSON.stringify({ screen: only, press: step[0], styles, why: why.slice(0, 4000), selectors }) + '\n',
  );
}
await browser.close();
process.exit(0);
