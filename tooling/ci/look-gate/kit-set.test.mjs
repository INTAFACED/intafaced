import test from 'node:test';
import assert from 'node:assert/strict';
import * as gate from './look-gate.mjs';
import { newFindings, verdict } from './policy.mjs';

let browser = null;
let why = '';
try {
  const { chromium } = await import('@playwright/test');
  browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
} catch (error) {
  why = String(error?.message ?? error).split('\n')[0];
}
const skip = browser ? false : `no Chromium to drive: ${why}`;
test.after(() => browser?.close());
const { KIT_CONFIG, judgeKit, measureKit, offKit, offKitSection } = gate;

test('the look gate measures every Customer page against the desk kit', () => {
  for (const f of ['measureKit', 'judgeKit', 'offKit', 'offKitSection'])
    assert.equal(typeof gate[f], 'function', `look-gate.mjs carries ${f}`);
  assert.equal(typeof gate.KIT_CONFIG?.oldNames, 'string');
});

const DESK = `:root {
  --lit-font-ui: 'Kitface', sans-serif; --lit-font-mono: 'Kitmono', monospace;
  --lit-type-title-size: 22px; --lit-type-body-size: 14px; --lit-type-label-size: 12px;
  --lit-row-h: 41px; --lit-table-head-h: 30px;
  --lit-radius-panel: 12px; --lit-radius-control: 6px;
  --lit-t-quick: 120ms; --lit-ease: ease-out;
  --if-space-2: 8px; --if-dur-200: 200ms; --if-text-sm: 12px; --if-fg: #eee; --color-ink: #111;
}
body { margin: 0; }
main { font-family: var(--lit-font-ui); font-size: var(--lit-type-body-size); }
td { padding: 0; }
h1 { margin: 0; font-size: var(--lit-type-title-size); }`;

async function kitOn(room, css = '', product = '') {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    await page.setContent(
      `<!doctype html><html lang="en"${product && ` data-product="${product}"`}><head><style>${DESK}${css}</style></head><body><header><button>Shell</button></header><main>${room}</main></body></html>`,
    );
    return judgeKit(await page.evaluate(measureKit, KIT_CONFIG));
  } finally {
    await context.close();
  }
}

const CLEAN = `<section style="border-radius: var(--lit-radius-panel); padding: var(--if-space-2)">
  <h1>Money</h1><span style="font-size: var(--lit-type-label-size)">Label</span>
  <code style="font-family: var(--lit-font-mono)">0xabc</code>
  <div class="lt-field"><label>Amount <input></label></div>
  <button class="lt-button" style="border-radius: 999px">Send</button>
  <span style="border-radius: 50%; width: 2rem; display: inline-block">o</span>
  <table><tr style="height: 41px"><td>Row</td></tr><tr style="height: 30px"><td>Head</td></tr><tr><td>One<br>two<br>three<br>four</td></tr></table>
  <div style="transition: opacity var(--lit-t-quick) var(--lit-ease)">Moves</div>
  <div style="transition: opacity var(--if-dur-200) var(--lit-ease)">Moves too</div>
</section>`;

test('a room drawn wholly from the desk kit has no finding', { skip }, async () => {
  const kit = await kitOn(CLEAN);
  assert.deepEqual(kit.findings, {});
  assert.equal(kit.note, '');
});

test('the older wrapper is a finding', { skip }, async () => {
  const kit = await kitOn('<div class="legacy-room"><h1>Old</h1></div>');
  assert.deepEqual(kit.findings['kit-wrapper'], ['renders in the older wrapper (app/LegacyRoom.tsx, .legacy-room)']);
  assert.deepEqual((await kitOn('<div class="if-business"><h1>Old</h1></div>')).findings['kit-wrapper']?.length, 1);
});

test('an old token name that reaches the room is a finding, by name; the space steps and motion names are not', { skip }, async () => {
  const kit = await kitOn(
    '<p class="old">Old colour</p><p style="font-size: var(--if-text-sm)">Old size</p><p class="ink">Ink</p><p class="hid">Hidden</p><span class="lt-tag">Kit</span>',
    '.old { color: var(--if-fg); padding: var(--if-space-2); transition: color var(--if-dur-200) } .ink { color: var(--color-ink) } .hid { display: none; color: var(--color-gone) } .lt-tag { color: var(--if-fg-2) }',
  );
  assert.deepEqual(kit.findings['kit-token'], ['reads --color-ink', 'reads --if-fg', 'reads --if-text-sm']);
  assert.match(kit.note, /reads --if-fg at p\.old/);
});

test('a raw browser control in the room is a finding; a kit part and the shell are not', { skip }, async () => {
  const kit = await kitOn(
    '<button>Raw</button><input type="text" aria-label="Raw"><select aria-label="Pick"><option>A</option></select><button class="lt-button">Kit</button><div class="lt-field"><textarea aria-label="Kit"></textarea></div><button style="display:none">Hidden</button>',
  );
  assert.deepEqual(kit.findings['kit-control'], ['raw <button>', 'raw <input type=text>', 'raw <select>']);
  const own = await kitOn(
    '<button class="lt-chart-mark">Entry</button><div class="lt-disclosure"><h3 class="lt-disclosure-head"><button>More</button></h3></div>',
  );
  assert.equal(own.findings['kit-control'], undefined);
  const inKit = await kitOn(
    '<section class="lt-panel"><button>Raw</button></section><div class="lt-disclosure"><div class="lt-disclosure-body"><textarea aria-label="Raw"></textarea></div></div>',
  );
  assert.deepEqual(inKit.findings['kit-control'], ['raw <button>', 'raw <textarea>']);
});

test('a font, type size, radius, row height, duration or easing outside the desk set is a finding', { skip }, async () => {
  const cases = [
    ['<p style="font-family: Arial">Text</p>', 'font arial'],
    ['<p style="font-size: 13px">Text</p>', 'type size 13px'],
    ['<div style="border-radius: 10px; width: 5rem; height: 5rem"></div>', 'radius 10px'],
    ['<table><tr style="height: 52px"><td>Row</td></tr></table>', 'row height 52px'],
    ['<div style="transition: opacity 300ms var(--lit-ease)">Moves</div>', 'duration 0.3s'],
    ['<div style="transition: opacity var(--lit-t-quick) linear">Moves</div>', 'easing linear'],
  ];
  for (const [room, words] of cases) {
    const kit = await kitOn(room);
    assert.deepEqual(kit.findings['kit-scale'], [words], room);
  }
  assert.deepEqual((await kitOn('<span class="lt-tag" style="font-size: 9px; border-radius: 3px">Kit</span>')).findings, {});
});

// Catches: a kit part on the desk printing words too small to read, which the scale check skips because the part is the kit's;
// and the desk's own short rows (a book level, a trade) being refused, or any other short row let through with them.
test('on the desk no words are under its least size but the letter on a coin, and only its own short rows pass', { skip }, async () => {
  const css = ':root { --ds-h-book: 16px; --ds-h-tape: 14px; --ds-r-key: 3px; }';
  const row = (h) => `<div role="table"><div role="row" style="height: ${h}px; overflow: hidden">1</div></div>`;
  const small = '<button class="lt-button" style="font-size: 10px">Max</button>';
  const coin = '<span data-fallback="lettered" style="font-size: 10px">B</span>';
  const scale = async (room, product = 'desk') => (await kitOn(room, css, product)).findings['kit-scale'];
  assert.deepEqual(await scale(small), ['type size 10px, under the least the desk sets']);
  assert.equal(await scale(small, 'desktop'), undefined);
  assert.equal(await scale(`<div class="lt-asset">${coin}</div>${row(16)}${row(14)}<i style="border-radius: 3px"></i>`), undefined);
  assert.deepEqual(await scale(row(19)), ['row height 19px']);
});

test('a scope that maps an old name, an empty spacer row and text at size 0 are no findings (#13834 first run)', { skip }, async () => {
  const kit = await kitOn(
    '<div class="scope"><p>Mapped</p><p class="uses">Uses</p></div><table><tr style="height: 1px"><td></td></tr></table><p style="font-size: 0">x</p><p style="--alias: var(--if-fg)">Inline alias</p>',
    '.scope { --ink: var(--if-fg); --edge: var(--color-ink) } .uses { color: var(--if-fg-2) }',
  );
  assert.deepEqual(kit.findings, { 'kit-token': ['reads --if-fg-2'] });
});

test(
  'an old name read through a shorthand is a finding, in a rule and in a style attribute; an icon-only row is judged',
  { skip },
  async () => {
    const kit = await kitOn(
      '<p class="edge">Edge</p><p style="background: var(--if-panel) no-repeat">Panel</p><table><tr style="height: 52px"><td><svg width="10" height="10"></svg></td></tr></table>',
      '.edge { border: 1px solid var(--if-line) }',
    );
    assert.deepEqual(kit.findings['kit-token'], ['reads --if-line', 'reads --if-panel']);
    assert.deepEqual(kit.findings['kit-scale'], ['row height 52px']);
  },
);

// Catches: the kit check exempting [data-system="app"] from legacy wrappers, --if-*/--lit-* reads, or raw controls, or
// judging valid APP parts by the desk lit kit (project-state decision PR #4911, #15184); runs only in a browser DOM.
test(
  'an app-system subtree passes valid app parts and blocks legacy wrappers, old/lit tokens and raw controls (#15184)',
  { skip },
  async () => {
    const appTokens =
      '[data-system="app"] { --app-font-ui: var(--lit-font-ui); --app-t-title: 24px; --app-t-body: 15px; --app-r-panel: 12px; }';
    const cleanApp =
      '<div data-system="app"><h2 class="app-title" style="font-size: var(--app-t-title)">Help</h2><button class="app-key">Ask</button><input type="text" class="app-field__in" aria-label="Search"></div>';
    assert.deepEqual((await kitOn(cleanApp, appTokens)).findings, {});
    const dirtyApp =
      '<div data-system="app"><div class="legacy-room"><p class="ring">Old</p><p class="litmix">Lit</p><button>Raw</button></div></div>';
    const dirtyCss = `${appTokens} .ring { outline: 1px solid var(--if-focus) } .litmix { color: var(--lit-text-1) }`;
    const appFindings = (await kitOn(dirtyApp, dirtyCss)).findings;
    assert.deepEqual(appFindings['kit-wrapper'], ['renders in the older wrapper (app/LegacyRoom.tsx, .legacy-room)']);
    assert.deepEqual(appFindings['kit-token'], ['reads --if-focus', 'reads --lit-text-1']);
    assert.deepEqual(appFindings['kit-control'], ['raw <button>']);
    const faults =
      '<h2 style="font-size: 24px">Help</h2><button class="app-key">Ask</button><input type="text" class="app-field__in" aria-label="Search"><p class="ring">Focus</p>';
    const css = '.ring { outline: 1px solid var(--if-focus) }';
    const lit = await kitOn(faults, css);
    assert.deepEqual(lit.findings['kit-control'], ['raw <button>', 'raw <input type=text>']);
    assert.ok(lit.findings['kit-scale'].includes('type size 24px'));
    assert.deepEqual(lit.findings['kit-token'], ['reads --if-focus']);
  },
);

test('a finding keeps its identity when its value moves, so only a kind a route newly fails is new', () => {
  const row = (findings) => [{ target: '/money', viewport: 'phone', customer: true, findings }];
  assert.deepEqual(newFindings(row({ 'kit-scale': ['type size 13px'] }), row({ 'kit-scale': ['type size 15px'] })), []);
  assert.deepEqual(newFindings(row({}), row({ 'kit-control': ['raw <button>'] })), [
    { target: '/money', viewport: 'phone', kind: 'kit-control', items: ['raw <button>'] },
  ]);
});

// Catches: the look gate blocking a PR on an old axe finding whose node only got a new React id (#15309); the key
// is a string and only this case feeds newFindings a selector with a generated id.
test('an axe finding keeps its identity when only the generated id of its node changes (#15309)', () => {
  const row = (axe) => [{ target: '/money', viewport: 'phone', customer: true, findings: { axe } }];
  assert.deepEqual(newFindings(row(['target-size ×1: #base-ui-_r_8a_']), row(['target-size ×1: #base-ui-_r_7p_'])), []);
  assert.deepEqual(newFindings(row(['target-size ×1: #\\:r1\\: > span']), row(['target-size ×1: #\\:rq\\: > span'])), []);
  assert.deepEqual(newFindings(row(['target-size ×1: #pay']), row(['target-size ×1: #send'])), [
    { target: '/money', viewport: 'phone', kind: 'axe', items: ['target-size ×1: #send'] },
  ]);
});

test('the report names every Customer page still off the kit', () => {
  const rows = [
    { target: '/money', viewport: 'phone', customer: true, findings: { 'kit-wrapper': ['x'] } },
    { target: '/money', viewport: 'computer', customer: true, findings: { 'kit-scale': ['y'], axe: ['z'] } },
    { target: '/', viewport: 'phone', customer: true, findings: {} },
    { target: 'kit-gallery', viewport: 'phone', findings: { 'kit-scale': ['y'] } },
  ];
  assert.deepEqual(offKit(rows), [{ route: '/money', kinds: ['kit-wrapper', 'kit-scale'] }]);
  assert.deepEqual(offKitSection(rows).slice(0, 3), [
    '## Off the kit (#13834): 1 of 2 Customer pages',
    '',
    '- /money: kit-wrapper, kit-scale',
  ]);
});

// Catches: APP runtime enforcement missing off-scale font/type/radius inside .app-panel, raw controls inside APP
// layout containers, sub-44px phone tap targets, or packages/ui/src/app/ changes in policy.verdict (project-state decision PR #4930, project-state decision PR #4936).
test(
  'APP-scale enforcement catches off-scale values, raw controls in .app-panel, sub-44px phone tap targets, and passes clean APP rooms and the desk (project-state decision PR #4930, project-state decision PR #4936)',
  { skip },
  async () => {
    const appCss = `[data-system="app"] {
      --app-font-ui: 'Kitface', sans-serif;
      --app-t-title: 24px;
      --app-t-body: 15px;
      --app-r-panel: 12px;
      --app-hit: 44px;
      font-family: var(--app-font-ui);
      font-size: var(--app-t-body);
    }
    .app-key, .app-pill, .ti-btn { font-family: var(--app-font-ui); font-size: var(--app-t-body); min-width: 44px; min-height: 44px; border-radius: var(--app-r-panel); }
    .app-chip { position: relative; font-family: var(--app-font-ui); font-size: var(--app-t-body); width: 44px; height: 28px; }
    .app-chip::after { content: ''; position: absolute; width: 44px; height: 44px; }`;
    const planted = `<div data-system="app" class="app-shell"><section class="app-panel">
      <p style="font-family: Arial">Off font</p>
      <p style="font-size: 19px">Off size</p>
      <div style="border-radius: 17px; width: 5rem; height: 5rem"></div>
      <button>Raw inside panel</button>
      <button class="app-key" style="width: 30px; height: 28px; min-width: 0; min-height: 0">Tiny</button>
      <p style="color: var(--lit-text-1)">Lit leak</p>
    </section></div>`;
    const bad = (await kitOn(planted, appCss)).findings;
    assert.ok(bad['kit-scale'].includes('font arial'), String(bad['kit-scale']));
    assert.ok(bad['kit-scale'].includes('type size 19px'), String(bad['kit-scale']));
    assert.ok(bad['kit-scale'].includes('radius 17px'), String(bad['kit-scale']));
    assert.ok(bad['kit-scale'].includes('tap target 30x28px (< 44px)'), String(bad['kit-scale']));
    assert.deepEqual(bad['kit-control'], ['raw <button>']);
    assert.deepEqual(bad['kit-token'], ['reads --lit-text-1']);

    const clean = `<div data-system="app" class="app-shell"><section class="app-panel" style="border-radius: var(--app-r-panel)">
      <h2 style="font-size: var(--app-t-title)">Home</h2>
      <p style="font-size: var(--app-t-body)">Clean copy</p>
      <button class="app-key">Send</button>
      <button class="app-chip">1D</button>
      <button class="app-pill">Glass pill</button>
      <button class="ti-btn">Titanium</button>
    </section></div>`;
    assert.deepEqual((await kitOn(clean, appCss)).findings, {});

    const deskBare = `<div class="ds"><button class="lt-button" style="width: 30px; height: 28px">Desk</button><nav data-system="app"><button class="lt-button" style="width: 30px; height: 28px">Tab</button></nav></div>`;
    assert.deepEqual((await kitOn(deskBare, appCss)).findings, {});

    assert.equal(
      verdict({ failing: [{ target: '/home' }], changed: ['packages/ui/src/app/components/key.tsx'], today: '2026-12-14' }).mode,
      'block',
    );
  },
);
