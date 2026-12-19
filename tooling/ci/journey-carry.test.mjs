import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { CARRY_CODE_FILES, carriedHeads, quietDelta, scopedDirtyFiles, stripComments, supersededRuns } from './journey-carry.mjs';
import { CANARY } from './journey-touch.mjs';

const same = (a, b) => stripComments(a) !== null && stripComments(a) === stripComments(b);

test('stripComments: a change to comments or blank space alone reads as the same code', () => {
  assert.ok(same('const a = 1; // one\n', 'const a = 1; // uno\n'));
  assert.ok(same('/** doc */\nexport function f() { return 1 }', '/** new doc\n * more */\nexport function f() { return 1 }'));
  assert.ok(same('const t = `a${ x /* c */ }b`;', 'const t = `a${ x /* d */ }b`;'));
  assert.ok(same('a = b / c / d; // c', 'a = b / c / d; // d'));
  assert.ok(same('f(a,  b)', 'f(a, b)'));
});

test('stripComments: any change to code, a string, a template or a regular expression reads as code', () => {
  assert.ok(!same('const a = 1;\n', 'const a = 2;\n'));
  assert.ok(!same('const u = `https://a`;\n', 'const u = `https://b`;\n'));
  assert.ok(!same('const u = "https://a";', 'const u = "https://b";'));
  assert.ok(!same("const u = 'a /* b */ c';", "const u = 'a /* d */ c';"));
  assert.ok(!same('const r = /\\/\\/a/; // x', 'const r = /\\/\\/b/; // x'));
  assert.ok(!same('const r = /[/]a/;', 'const r = /[/]b/;'));
  assert.ok(!same('const t = `a${ {b:1}.b }c // words`;', 'const t = `a${ {b:1}.b }c // changed`;'));
  assert.ok(!same('return /*\n*/ x', 'return /* */ x'));
  assert.ok(!same('a\n(b)', 'a (b)'));
});

test("stripComments: what it can't read for certain is null, never a guess", () => {
  assert.equal(stripComments('if (x) /re/.test(y) // c'), null);
  assert.equal(stripComments('const s = "open'), null);
  assert.equal(stripComments('const t = `open'), null);
  assert.equal(stripComments('/* open'), null);
  assert.equal(stripComments('const r = /open\n'), null);
});

test("stripComments: no change to any token of this repository's own code goes unseen", () => {
  for (const f of ['tooling/ci/journey-carry.mjs', 'tooling/ci/journey-touch.mjs']) {
    const text = readFileSync(f, 'utf8');
    const base = stripComments(text);
    assert.notEqual(base, null, f);
    let n = 0;
    for (const m of text.matchAll(/(?<![A-Za-z0-9_$])[A-Za-z_$][A-Za-z0-9_$]*|'[^'\n\\]{1,20}'/g)) {
      if (n++ > 400) break;
      const at = m.index + (m[0].startsWith("'") ? 1 : 0);
      const changed = text.slice(0, at) + 'Q' + text.slice(at);
      const inComment = stripComments(changed) === base;
      if (inComment) {
        const line = text.slice(text.lastIndexOf('\n', m.index) + 1, m.index);
        assert.ok(
          /\/\/|^\s*\*|\/\*/.test(line),
          `${f}: ${JSON.stringify(m[0])} at ${m.index} read as a comment in ${JSON.stringify(line)}`,
        );
      }
    }
  }
});

const text = (files) => async (p, ref) => files[`${ref}:${p}`] ?? null;

test('quietDelta: files no journeys run reads, and code with only its comments changed, are quiet', async () => {
  const files = [
    { filename: 'services/svc-bank/src/accounts.test.ts', status: 'modified' },
    { filename: '.github/workflows/hl-faucet-activate.yml', status: 'modified' },
    { filename: 'services/svc-bank/src/accounts.ts', status: 'modified' },
  ];
  const got = await quietDelta({
    files,
    before: 'a',
    after: 'b',
    text: text({ 'a:services/svc-bank/src/accounts.ts': 'x(); // old\n', 'b:services/svc-bank/src/accounts.ts': 'x(); // new words\n' }),
  });
  assert.equal(got.quiet, true, got.why);
});

test('quietDelta: product code, a rename, a new file, JSX, an unreadable file or too many files are not quiet', async () => {
  const t = text({ 'a:p.ts': 'x(1)', 'b:p.ts': 'x(2)' });
  const not = async (files, tx = t) => (await quietDelta({ files, before: 'a', after: 'b', text: tx })).quiet;
  assert.equal(await not([{ filename: 'p.ts', status: 'modified' }]), false);
  assert.equal(await not([{ filename: 'services/svc-bank/src/a.ts', status: 'added' }]), false);
  assert.equal(
    await not([{ filename: 'services/svc-bank/src/b.ts', previous_filename: 'services/svc-bank/src/a.ts', status: 'renamed' }]),
    false,
  );
  assert.equal(await not([{ filename: 'apps/customer/src/A.tsx', status: 'modified' }], async () => '<a>// x</a>'), false);
  assert.equal(await not([{ filename: 'services/svc-bank/src/a.ts', status: 'modified' }], async () => null), false);
  const many = Array.from({ length: CARRY_CODE_FILES + 1 }, (_, i) => ({ filename: `services/svc-bank/src/f${i}.ts`, status: 'modified' }));
  assert.equal(await not(many, async () => 'x(); // same'), false);
  assert.equal(await not(Array.from({ length: 300 }, (_, i) => ({ filename: `AGENTS${i}.md`, status: 'modified' }))), false);
  assert.equal(await not(null), false);
  assert.equal(await not([{ filename: 'docs/runbooks/journey-baseline.json', status: 'modified' }]), false);
  assert.equal(await not([{ filename: '.github/workflows/real-app-journeys.yml', status: 'modified' }]), false);
});

const sha = (c) => c.repeat(40);

test('carriedHeads: reads back from the head and stops at the first commit that changed code', async () => {
  const [a, b, c, h] = ['a', 'b', 'c', 'd'].map(sha);
  const files = {
    [c]: [{ filename: 'AGENTS.md', status: 'modified' }],
    [b]: [{ filename: 'services/svc-bank/src/a.test.ts', status: 'modified' }],
    [a]: [{ filename: 'services/svc-bank/src/a.ts', status: 'modified' }],
  };
  const got = await carriedHeads({
    head: h,
    commits: [a, b, c, h],
    compare: async (base) => ({ status: 'ahead', files: files[base] }),
    text: async (_, ref) => (ref === a ? 'x(1)' : 'x(2)'),
  });
  assert.deepEqual(got.heads, [c, b]);
  assert.match(got.lines.at(-1), /services\/svc-bank\/src\/a\.ts changes code, not only its comments/);
});

test('carriedHeads: on a head a later push has passed, it reads back from that head, past none of the later commits', async () => {
  const [a, b, h] = ['a', 'b', 'c'].map(sha);
  const asked = [];
  const got = await carriedHeads({
    head: b,
    commits: [a, b, h],
    compare: async (base) => (asked.push(base), { status: 'ahead', files: [{ filename: 'AGENTS.md', status: 'modified' }] }),
    text: async () => null,
  });
  assert.deepEqual(got.heads, [a]);
  assert.deepEqual(asked, [a]);
});

test("carriedHeads: a commit the head doesn't hold, or a comparison that can't be read, carries nothing past it", async () => {
  const [a, h] = ['a', 'd'].map(sha);
  assert.deepEqual(
    (await carriedHeads({ head: h, commits: [a, h], compare: async () => ({ status: 'diverged', files: [] }), text: async () => null }))
      .heads,
    [],
  );
  const boom = await carriedHeads({
    head: h,
    commits: [a, h],
    compare: async () => {
      throw new Error('HTTP 502');
    },
    text: async () => null,
  });
  assert.deepEqual(boom.heads, []);
  assert.match(boom.lines[0], /could not be read/);
});

test("supersededRuns: stops this pull request's runs still going on another commit, never one the head carries", () => {
  const repo = 'INTAFACED/intafaced';
  const base = {
    event: 'pull_request',
    path: '.github/workflows/real-app-journeys.yml',
    head_branch: 'b1',
    repository: { full_name: repo },
    head_repository: { full_name: repo },
  };
  const runs = [
    { ...base, id: 1, head_sha: sha('a'), status: 'in_progress' },
    { ...base, id: 2, head_sha: sha('b'), status: 'queued' },
    { ...base, id: 3, head_sha: sha('c'), status: 'completed' },
    { ...base, id: 4, head_sha: sha('d'), status: 'in_progress' },
    { ...base, id: 5, head_sha: sha('a'), status: 'in_progress', head_branch: 'other' },
    { ...base, id: 6, head_sha: sha('a'), status: 'in_progress', event: 'workflow_dispatch' },
    { ...base, id: 9, head_sha: sha('a'), status: 'queued' },
  ];
  assert.deepEqual(supersededRuns(runs, { head: sha('d'), carried: [sha('b')], complete: true, self: 8, repo, branch: 'b1' }), [1]);
  assert.deepEqual(supersededRuns(runs, { head: sha('d'), carried: [sha('b')], complete: false, self: 8, repo, branch: 'b1' }), []);
});

test('stripComments: a bare carriage return, U+2028 or U+2029 ends a line comment in JavaScript, so it reads nothing (#11098 review)', () => {
  assert.equal(stripComments('a // c\rb()'), null);
  assert.equal(stripComments('a // c b()'), null);
  assert.equal(stripComments('a // c b()'), null);
  assert.ok(same('a(); // one\r\nb();\r\n', 'a(); // two\r\nb();\r\n'));
  assert.ok(!same('a(); // one\r\nb();\r\n', 'a(); // one\r\nc();\r\n'));
});

test('carriedHeads: complete only when the walk ends on a commit shown to change code, or carries every commit', async () => {
  const [a, b, h] = ['a', 'b', 'c'].map(sha);
  const quiet = [{ filename: 'AGENTS.md', status: 'modified' }];
  const code = [{ filename: 'services/svc-bank/src/a.ts', status: 'added' }];
  const walk = (filesOf) => carriedHeads({ head: h, commits: [a, b, h], compare: async (base) => filesOf(base), text: async () => null });
  assert.equal((await walk((x) => ({ status: 'ahead', files: x === b ? quiet : code }))).complete, true);
  assert.equal((await walk(() => ({ status: 'ahead', files: quiet }))).complete, true);
  assert.equal(
    (await walk(() => ({ status: 'ahead', files: [{ filename: 'services/svc-bank/src/a.ts', status: 'modified' }] }))).complete,
    false,
  );
  const boom = await walk(() => {
    throw new Error('HTTP 502');
  });
  assert.equal(boom.complete, false);
  const many = Array.from({ length: 12 }, (_, i) => i.toString(16).padStart(40, 'f'));
  const long = await carriedHeads({
    head: h,
    commits: [...many, h],
    compare: async () => ({ status: 'ahead', files: quiet }),
    text: async () => null,
  });
  assert.equal(long.complete, false);
});

test('stripComments: a comment a bundler reads is code, so changing it is a code change (CI review note on #11098)', () => {
  assert.ok(!same('import(/* webpackIgnore: true */ u)', 'import(/* webpackIgnore: false */ u)'));
  assert.ok(!same('const x = /*#__PURE__*/ f();', 'const x = f();'));
  assert.ok(!same('import(/* @vite-ignore */ u)', 'import(u)'));
  assert.ok(!same('x();\n//# sourceMappingURL=a.map\n', 'x();\n//# sourceMappingURL=b.map\n'));
  assert.ok(same('x(); // a plain note\n', 'x(); // another plain note\n'));
});

test('stripComments: a regular expression after `default` or `extends` is read as one (CI review note on #11098)', () => {
  assert.ok(!same('export default /[//]x/.test(a) ? 1 : 2', 'export default /[//]x/.test(a) ? 3 : 2'));
  assert.ok(!same('class A extends /[//]/.constructor {}', 'class B extends /[//]/.constructor {}'));
});

// Catches: scoped incremental carry failing open on shared UI/shell/added/removed/renamed/unmapped/truncated deltas or stopping an in-progress scoped run, which types, lint and existing quiet-only carry tests do not cover.
test('scopedDirtyFiles & carriedHeads (project-state#4915): mapped code delta carries every other journey, unsafe/unknown fails closed', async () => {
  const map = {
    journeys: ['J-a-01.pw.mjs', 'J-b-01.pw.mjs', 'J-c-01.pw.mjs', 'J-d-01.pw.mjs', ...CANARY],
    customer: {
      'apps/customer/src/features/a/Page.tsx': [0],
      'apps/customer/src/features/b/Page.tsx': [1],
      'apps/customer/src/features/c/Page.tsx': [2],
    },
    importers: {
      'apps/customer/src/features/a/page.css': ['apps/customer/src/features/a/Page.tsx'],
    },
    services: { 'services/svc-ledger': [1] },
    packages: { 'packages/contracts': [2] },
    consumers: { 'packages/contracts': ['apps/customer'] },
    full: { 'J-d-01.pw.mjs': 'incomplete' },
    busLogged: true,
  };
  const d1 = scopedDirtyFiles([{ filename: 'apps/customer/src/features/a/Page.tsx', status: 'modified' }], map);
  assert.deepEqual([...d1].sort(), ['J-a-01.pw.mjs', 'J-d-01.pw.mjs', ...CANARY].sort());
  const dJudge = scopedDirtyFiles([{ filename: 'tooling/ci/proven-steps.json', status: 'modified' }], map);
  assert.equal(dJudge.size, 0, 'judge-only change affects zero runtime journeys');
  const dCss = scopedDirtyFiles([{ filename: 'apps/customer/src/features/a/page.css', status: 'modified' }], map, {
    head: { texts: new Map([['apps/customer/src/features/a/page.css', '.a { color: red; }']]), based: new Set(), dirs: new Map() },
  });
  assert.deepEqual([...dCss].sort(), ['J-a-01.pw.mjs', 'J-d-01.pw.mjs', ...CANARY].sort());
  const dSvc = scopedDirtyFiles([{ filename: 'services/svc-ledger/src/post.ts', status: 'modified' }], map, { subscribes: () => false });
  assert.deepEqual([...dSvc].sort(), ['J-b-01.pw.mjs', 'J-d-01.pw.mjs', ...CANARY].sort());
  const dPkg = scopedDirtyFiles([{ filename: 'packages/contracts/src/a.ts', status: 'modified' }], map);
  assert.deepEqual([...dPkg].sort(), ['J-c-01.pw.mjs', 'J-d-01.pw.mjs', ...CANARY].sort());
  assert.equal(scopedDirtyFiles([{ filename: 'packages/ui/src/app/parts.css', status: 'modified' }], map), null, 'shared UI fails closed');
  assert.equal(
    scopedDirtyFiles([{ filename: 'apps/customer/src/app/Shell.tsx', status: 'modified' }], map),
    null,
    'app shell fails closed',
  );
  assert.equal(
    scopedDirtyFiles([{ filename: 'apps/customer/src/features/a/New.tsx', status: 'added' }], map),
    null,
    'added runtime file fails closed',
  );
  assert.equal(
    scopedDirtyFiles([{ filename: 'apps/customer/src/features/a/Page.tsx', status: 'removed' }], map),
    null,
    'removed runtime file fails closed',
  );
  assert.equal(
    scopedDirtyFiles(
      [
        {
          filename: 'apps/customer/src/features/a/Page2.tsx',
          previous_filename: 'apps/customer/src/features/a/Page.tsx',
          status: 'renamed',
        },
      ],
      map,
    ),
    null,
    'renamed runtime file fails closed',
  );
  assert.equal(
    scopedDirtyFiles([{ filename: 'apps/customer/src/features/unmapped/X.tsx', status: 'modified' }], map),
    null,
    'unmapped customer file fails closed',
  );
  assert.equal(
    scopedDirtyFiles(
      Array.from({ length: 300 }, (_, i) => ({ filename: `docs/f-${i}.md`, status: 'modified' })),
      map,
    ),
    null,
    'truncated compare fails closed',
  );

  const c1 = '1'.repeat(40);
  const c2 = '2'.repeat(40);
  const head = '3'.repeat(40);
  const res = await carriedHeads({
    head,
    commits: [c1, c2, head],
    compare: async (a) =>
      a === c2
        ? { status: 'ahead', files: [{ filename: 'apps/customer/src/features/a/Page.tsx', status: 'modified' }] }
        : { status: 'ahead', files: [{ filename: 'packages/ui/src/app/parts.css', status: 'modified' }] },
    text: async () => 'export const x = 1;',
    map,
  });
  assert.deepEqual(res.heads, []);
  assert.deepEqual(res.scoped, [{ sha: c2, excluded: ['J-a-01.pw.mjs', 'J-d-01.pw.mjs', ...CANARY].sort() }]);
  assert.equal(res.complete, true);

  const runs = [
    {
      id: 10,
      head_sha: c1,
      status: 'in_progress',
      event: 'pull_request',
      path: '.github/workflows/real-app-journeys.yml',
      head_branch: 'fix/x',
      repository: { full_name: 'INTAFACED/intafaced' },
      head_repository: { full_name: 'INTAFACED/intafaced' },
    },
    {
      id: 11,
      head_sha: c2,
      status: 'in_progress',
      event: 'pull_request',
      path: '.github/workflows/real-app-journeys.yml',
      head_branch: 'fix/x',
      repository: { full_name: 'INTAFACED/intafaced' },
      head_repository: { full_name: 'INTAFACED/intafaced' },
    },
  ];
  assert.deepEqual(
    supersededRuns(runs, {
      head,
      carried: res.heads,
      scoped: res.scoped,
      complete: res.complete,
      self: 99,
      repo: 'INTAFACED/intafaced',
      branch: 'fix/x',
    }),
    [10],
    'scoped ancestor run is kept, uncarried ancestor run is stopped',
  );
});
