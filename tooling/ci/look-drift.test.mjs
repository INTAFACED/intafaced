import test from 'node:test';
import assert from 'node:assert/strict';
import { judgeFile, judgeLine } from './look-drift.mjs';

function counter() {
  const eq = (got, want, m) => {
    eq.count++;
    assert.deepEqual(got, want, m);
  };
  eq.count = 0;
  return eq;
}
const css = (l) => judgeLine(l, 'css');

test('judgeLine: CSS colours, sizes and sides', () => {
  const eq = counter();
  eq(css('  color: #3f7dff;'), ['raw colour'], 'hex');
  eq(css('  background: rgba(0, 0, 0, 0.4);'), ['raw colour'], 'rgba');
  eq(css('  color: white;'), ['raw colour'], 'named');
  eq(css(`    url("data:image/svg+xml,%3Cpath stroke='%23e6e7e8'/%3E")`), ['raw colour'], 'hex inside an image URL');
  eq(css(`    url("data:image/svg+xml,%3Cpath stroke='currentColor' filter='url(%23add)'/%3E")`), [], 'an image with no colour of its own');
  eq(css('  border: 1px solid black;'), ['raw colour'], 'named in shorthand, 1px hairline passes');
  eq(css('  color: var(--lit-text-1);'), [], 'role token');
  eq(css('  background: rgb(var(--if-bg-rgb) / 0.5);'), [], 'rgb of a token');
  eq(css('  color: transparent;'), [], 'transparent');
  eq(css('  padding: 12px;'), ['pixel size'], 'px');
  eq(css('  padding: 0px;'), [], '0px');
  eq(css('  inline-size: calc(100% - var(--lit-gap));'), [], 'calc of a token');
  eq(css('@media (min-width: 768px) {'), [], 'px in a media query');
  eq(css('  outline: 2px solid var(--if-focus);'), [], 'a 2px focus ring is a line weight');
  eq(css('  border-block-end: 2px solid var(--lit-line);'), [], 'a 2px border');
  eq(css('  border-radius: 8px;'), ['pixel size'], 'a radius is a size');
  eq(css('  border: 3px solid var(--lit-line);'), ['pixel size'], 'a heavy border needs a token');
  eq(css('  margin-left: auto;'), ['physical side'], 'margin-left');
  eq(css('  left: 0;'), ['physical side'], 'left:');
  eq(css('  text-align: right;'), ['physical side'], 'text-align right');
  eq(css('  border-top-left-radius: var(--lit-r);'), ['physical side'], 'physical corner');
  eq(css('  margin-inline-start: auto;'), [], 'logical');
  eq(css('  inset-inline-start: 0;'), [], 'logical inset');
  eq(css('  text-align: start;'), [], 'text-align start');
  eq(css('  grid-template-areas: "left right";'), [], 'words in a string are not properties');
  eq(css('  color: #fff; /* look-drift-allow: the payment network asks for its exact mark colour */'), [], 'allowed');
  eq(css('  /* was #fff */ color: var(--lit-text-1);'), [], 'comment ignored');
  eq(css('  transition: transform 120ms var(--lit-ease);'), [], 'ms is not px');
  eq(css('  margin-top: -12px;'), ['pixel size'], 'negative px');
  eq(css('  transform: translateX(-4px);'), ['pixel size'], 'negative px in a function');
  eq(css('  margin-block-start: -1px;'), [], 'negative hairline');
  eq(css('a { color: white }'), ['raw colour'], 'named colour before a closing brace');
  eq(css('#add-button { display: none; }'), [], 'an id selector is not a colour');
  eq(css('a[href="#face"] { text-decoration: underline; }'), [], 'an attribute selector is not a colour');
  eq(css('#add,'), [], 'a selector list line');
  eq(css('    #0a0a0a 3%, #ececec 20%,'), ['raw colour'], 'a gradient carried over a line');
  assert.equal(eq.count, 36, 'every case ran');
});

test('judgeFile: scope, changed lines and what is not judged', () => {
  const eq = counter();
  const f = (path, text, only) => judgeFile(path, text, only).findings.length;
  eq(f('apps/customer/src/x.css', 'a { color: #fff; }'), 1, 'new file judged');
  eq(f('packages/ui/src/lit/templates/balance.css', '.b { padding: 12px; }'), 1, 'a template is judged');
  eq(f('packages/ui/src/components/table.css', '.t { padding: 12px; }'), 0, 'kit components are the system');
  eq(f('apps/customer/src/x.css', 'a { color: #fff; }\nb { color: var(--lit-text-1); }', new Set([2])), 0, 'only changed lines');
  eq(f('packages/ui/src/theme/tokens.css', ':root { --if-bg: #000; }'), 0, 'token definitions not judged');
  eq(f('packages/ui/src/lit/lit.css', ':root { --lit-page: #05070d; }'), 0, 'lit token values not judged');
  eq(f('packages/ui/src/lit/components/key.css', '.k { inline-size: 18px; }'), 0, 'a lit component may hold structural px');
  eq(f('packages/ui/src/lit/components/key.css', '.k { margin-left: var(--lit-gap); }'), 1, 'a lit component may not use physical sides');
  eq(f('packages/ui/src/lit/components/key.css', '.k { color: #fff; }'), 1, 'a lit component may not use raw colours');
  eq(f('packages/ui/src/lit/components/key.tsx', `<i className="border-l" />`), 1, 'a lit component may not use a Tailwind physical side');
  eq(f('apps/customer/src/features/home/screen/home.test.tsx', `expect(x).toBe('#fff')`), 0, 'tests not judged');
  eq(f('apps/customer/src/shared/wire.fixtures.mjs', `const c = '#fff';`), 0, 'fixtures not judged');
  eq(f('services/svc-bank/src/x.ts', `const c = '#fff';`), 0, 'out of scope');
  eq(
    f('apps/customer/src/x.css', '@media (max-width: 600px) {\n  a { padding: 4px; }\n}\nb { padding: 4px; }'),
    1,
    'px inside a query block passes, after it fails',
  );
  eq(
    f('apps/customer/src/x.css', '@media (min-width: 768px)\n{\n  a { padding: 4px; }\n}\nb { padding: 4px; }'),
    1,
    'query brace on the next line',
  );
  eq(f('apps/customer/src/x.css', '@supports (display: grid) {\n  a { padding: 40px; }\n}'), 1, '@supports is not a query');
  eq(
    f('apps/customer/src/x.css', 'a::before { content: "{"; }\n@media (min-width: 9px) {\n a { padding: 4px; }\n}\nb { padding: 4px; }'),
    1,
    'braces in strings are not counted',
  );
  eq(
    f(
      'packages/ui/src/lit/templates/templates.css',
      '/*\n * Rooms are 720px wide on a phone,\n * and the band was #fff once.\n */\n.a { color: var(--lit-text-1); }',
    ),
    0,
    'every line of a CSS block comment that spans lines is skipped',
  );
  eq(f('apps/customer/src/x.css', '/* open\n  still 12px\n*/ a { padding: 12px; }'), 1, 'code after a block comment closes is judged');
  eq(
    f('apps/customer/src/x.tsx', 'const a = 1; /* was\n  #fff and ml-2\n*/\nconst s = { marginLeft: 4 };'),
    1,
    'a TS block comment that spans lines is skipped, the code after it is not',
  );
  eq(
    f('apps/customer/src/x.tsx', "const g = '/*'; const c = 'drop-shadow(0 0 4px #3f7dff)';"),
    2,
    'a comment opener in a string opens nothing (px and colour found)',
  );
  eq(
    f('apps/customer/src/x.tsx', "// see /* here\nconst c = 'drop-shadow(0 0 4px #3f7dff)';"),
    2,
    'a comment opener after // opens nothing (px and colour found)',
  );
  eq(f('packages/ui/src/lit/templates/__gallery__/gallery.css', '.g { padding: 24px; color: #fff; }'), 0, 'the TEST gallery is not judged');
  eq(f('packages/ui/src/components/__gallery__/KitSections.tsx', `<i style={{ color: '#fff' }} />`), 0, 'the kit gallery is not judged');
  eq(f('packages/ui/src/lit/fx/glow.css', '.g { box-shadow: 0 0 2rem rgba(63, 125, 255, 0.4); }'), 1, 'lit/fx colours come from roles');
  eq(f('packages/ui/src/lit/fx/glow.css', '.g { box-shadow: 0 0 2rem var(--lit-glow); }'), 0, 'lit/fx role colour passes');
  eq(f('apps/customer/public/assets/vendor.js', "a.style.color='#fff'"), 0, '.js is not judged (see the header)');
  eq(f('apps/customer/src/features/more/playwright.config.ts', `viewport: '1280px'`), 0, 'a playwright config is not judged');
  eq(
    judgeFile('apps/customer/src/x.css', 'a { color: #fff; } /* look-drift-allow: exact partner mark colour */').allowed.length,
    1,
    'allowed lines listed',
  );
  assert.equal(eq.count, 29, 'every case ran');
});

test('judgeFile: rule 5, a room never restyles a kit part (issue 12064)', () => {
  const eq = counter();
  const r = (path, text) => judgeFile(path, text).findings.map((x) => x.rule);
  eq(
    r('apps/customer/src/features/trade/screen/perps/ticket.css', '.pd .lit-button {\n  border-radius: 0;\n}'),
    ['kit part restyled'],
    'a room selector naming .lit-button fails',
  );
  eq(
    r('apps/customer/src/x.css', '.pd .lit-segmented button { flex: 1 1 auto; }'),
    ['kit part restyled'],
    'on one line with its declarations',
  );
  eq(
    r('apps/customer/src/x.css', '.a .lit-field-control,\n.a .lt-field {\n  display: grid;\n}'),
    ['kit part restyled'],
    'a selector list line names it',
  );
  eq(r('apps/customer/src/x.css', '.x :is(.lt-button, .lit-button) {\n  white-space: nowrap;\n}'), ['kit part restyled'], 'inside :is()');
  eq(
    r('apps/customer/src/x.css', '@media (min-width: 64rem) {\n  .pd .lit-button[data-tone] { color: var(--lit-text-1); }\n}'),
    ['kit part restyled'],
    'inside a query',
  );
  eq(r('apps/customer/src/x.css', '.pd {\n  --lit-radius: 0;\n}'), [], "a room setting the kit's tokens on its own wrapper passes");
  eq(r('apps/customer/src/x.css', '.pd .lt-button { gap: 0.5rem; }'), [], 'an older lt- class is not the lit kit');
  eq(r('apps/customer/src/x.css', '.pd-panel { background: var(--lit-solid-bg); }'), [], 'a lit token in a value is not a class');
  eq(r('apps/customer/src/x.css', '/* was .pd .lit-button { } */\n.pd { gap: 0; }'), [], 'a comment is not a selector');
  eq(
    r('packages/ui/src/lit/components/components.css', "[data-lit-keys='row'] .lit-button {\n  white-space: nowrap;\n}"),
    [],
    'a kit file naming .lit-button passes',
  );
  eq(
    r('packages/ui/src/lit/templates/templates.css', '.lit-room .lit-button { gap: 0.5rem; }'),
    [],
    'a template file naming .lit-button passes',
  );
  eq(r('apps/customer/src/x.tsx', `<div className="pd lit-button" />`), [], 'a class name in TSX is not a CSS selector');
  assert.equal(eq.count, 12, 'every case ran');
});

test('judgeFile: rule 6, a room never reads an old token name, and is told the role (issue 13342)', () => {
  const eq = counter();
  const rule = (path, text) => judgeFile(path, text).findings.map((x) => [x.rule, x.use]);
  const room = (line) => rule('apps/customer/src/features/x/X.css', `.x {\n${line}\n}`)[0] ?? [];
  const tsx = (line) => rule('apps/customer/src/features/x/X.tsx', line)[0] ?? [];
  const old = [
    ['--color-muted', '--lit-text-2'],
    ['--color-divider', '--lit-line-strong'],
    ['--color-shell', '--lit-page-2'],
    ['--color-positive', '--lit-up-text'],
    ['--color-something-new', 'a --lit-* colour role'],
    ['--font-sans', '--lit-font-ui'],
    ['--text-14', '--lit-type-body-size'],
    ['--text-15', '--lit-type-notice-size'],
    ['--text-18', '--lit-type-heading-size'],
    ['--spacing-12', 'a --lit-gap-* or --lit-pad-* role, or --if-space-*'],
    ['--if-fg', '--lit-text-1'],
    ['--if-fg-2', '--lit-text-2'],
    ['--if-bg', '--lit-page'],
    ['--if-lime', '--lit-accent-fill'],
    ['--if-up-text', '--lit-up-text'],
    ['--if-down-bg', 'color-mix() of --lit-down'],
    ['--if-text', '--lit-text-1'],
    ['--if-text-muted', '--lit-text-2'],
    ['--if-text-xs', '--lit-type-micro-size'],
    ['--if-text-base', '--lit-type-body-size'],
    ['--if-leading-base', '--lit-type-body-line'],
    ['--if-weight-md', '--lit-type-heading-weight'],
    ['--if-font-ui', '--lit-font-ui'],
    ['--if-font-mono', '--lit-font-mono'],
    ['--if-r-md', '--lit-radius-tile'],
    ['--if-radius-lg', '--lit-radius-panel'],
    ['--if-r-pill', '--lit-radius-key'],
  ];
  for (const [name, use] of old) {
    eq(room(`  color: var(${name});`), ['old token name', [`${name} -> ${use}`]], `${name} in a room's CSS`);
    eq(tsx(`<div style={{ color: 'var(${name})' }} />`), ['old token name', [`${name} -> ${use}`]], `${name} in a room's TSX`);
  }
  eq(
    tsx(`<p className="text-[var(--if-fg-3)] font-(--font-sans)" />`),
    ['old token name', ['--if-fg-3 -> --lit-text-3', '--font-sans -> --lit-font-ui']],
    'Tailwind arbitrary values',
  );
  const stays = [
    '--if-space-2',
    '--if-space-1-5',
    '--if-dur-200',
    '--if-ease',
    '--if-ease-medium',
    '--if-t-fast',
    '--if-row-h',
    '--if-gutter',
    '--lit-text-1',
    '--lit-type-body-size',
    '--text-xs',
    '--font-mono',
  ];
  for (const name of stays) {
    eq(room(`  gap: var(${name});`), [], `${name} passes`);
  }
  eq(room('  --if-fg: var(--lit-text-1);'), [], 'setting an old name is not reading it');
  eq(room('  /* was var(--if-fg) */ color: var(--lit-text-1);'), [], 'a comment is not a read');
  eq(tsx(`const c = 'var(--lit-text-1)'; // was var(--if-fg)`), [], 'a line comment is not a read');
  eq(rule('packages/ui/src/lit/components/x.css', '.a {\n  color: var(--if-fg);\n}'), [], 'the kit itself is not a room');
  eq(judgeLine('  color: var(--if-fg);', 'css'), [], 'outside a room the rule is off');
  eq(
    judgeFile(
      'apps/customer/src/features/x/X.css',
      '.x {\n  color: var(--if-fg);\n  gap: var(--color-muted);\n}',
      new Set([3]),
    ).findings.map((x) => x.line),
    [3],
    'only added lines are judged',
  );
  assert.equal(eq.count, old.length * 2 + 1 + stays.length + 6, 'every case ran');
});
