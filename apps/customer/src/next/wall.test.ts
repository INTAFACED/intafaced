// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('..', import.meta.url));
const TEST = /\.(test|testkit|fixtures)\.tsx?$/;
/** Packages that draw the old look or bring its icons and its style engine. */
const OLD_PACKAGE = /^(@intafaced\/ui|lucide-react|tailwindcss|@tailwindcss\/[\w-]+)(\/|$)/;

interface Import {
  from: string;
  line: number;
}

interface Syntax {
  type?: string;
  start?: number;
  value?: unknown;
  source?: Syntax | null;
  specifiers?: Syntax[];
  importKind?: string;
  exportKind?: string;
}
const isType = (one: Syntax) => one.importKind === 'type' || one.exportKind === 'type';

/** Everything a file loads when it runs, now or later: imports, re-exports and `import()`. Types load nothing. */
function importsOf(file: string): Import[] {
  const code = readFileSync(file, 'utf8');
  const { program, errors } = parseSync(file, code);
  if (errors.length > 0) throw new Error(`${file}: ${errors[0]!.message}`);
  const found: Import[] = [];
  const add = (from: string, at: number) => found.push({ from, line: code.slice(0, at).split('\n').length });
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== 'object' || node === null) return;
    const one = node as Syntax;
    if (/^(Import|ExportNamed|ExportAll)Declaration$/.test(one.type ?? '') && one.source) {
      const names = one.specifiers ?? [];
      if (!isType(one) && !(names.length > 0 && names.every(isType))) add(String(one.source.value), one.start ?? 0);
    }
    if (one.type === 'ImportExpression')
      add(typeof one.source?.value === 'string' ? one.source.value : '(a path built from values)', one.start ?? 0);
    Object.values(one).forEach(visit);
  };
  visit(program);
  return found;
}

const fileOf = (path: string) =>
  [path, `${path}.ts`, `${path}.tsx`, join(path, 'index.ts'), join(path, 'index.tsx')].find(
    (one) => existsSync(one) && statSync(one).isFile(),
  );

/** Every way from `src/next/` to something old, as the chain of files that leads to it. */
function oldBehind(src: string): string[] {
  const next = join(src, 'next') + sep;
  const name = (file: string) => relative(src, file);
  const start = (readdirSync(next, { recursive: true }) as string[])
    .map((one) => join(next, one))
    .filter((one) => /\.tsx?$/.test(one) && !TEST.test(one));
  const found: string[] = [];
  const seen = new Set(start);
  const queue = start.map((file) => ({ file, way: name(file) }));
  for (let at = queue.shift(); at; at = queue.shift()) {
    for (const { from, line } of importsOf(at.file)) {
      const way = `${at.way}:${line} -> `;
      if (!from.startsWith('.')) {
        if (OLD_PACKAGE.test(from) || from.startsWith('(')) found.push(way + from);
        continue;
      }
      const file = fileOf(join(dirname(at.file), from.replace(/\?.*$/, '')));
      if (!file) {
        found.push(`${way}${from} (no such file)`);
        continue;
      }
      if (seen.has(file)) continue;
      seen.add(file);
      const own = file.startsWith(next);
      if (!own && !/\.[cm]?[jt]s$/.test(file)) found.push(way + name(file));
      else if (/\.[cm]?[jt]sx?$/.test(file)) queue.push({ file, way: way + name(file) });
    }
  }
  return found;
}

/** What prepares, signs or sends something at the exchange. Only the engine's own files may name it. */
const SENDS = new Set([
  ...['prepare', 'submit', 'resend', 'sendPrepared', 'createVenueActions', 'createOrders', 'acting', 'startSession'],
  ...['createProtection', 'cancelProtection', 'moveTrigger', 'breakeven', 'prepareProtectionAgent', 'signWithSessionKey', 'runSignRequest'],
]);
/** The ways round every client: a request written by hand. */
const BY_HAND = new Set(['fetch', 'XMLHttpRequest', 'sendBeacon', 'WebSocket']);
const ENGINE = /^next\/live\/(orders\/|(access|engine)\.ts$)/;

/** Every place in `src/next/` outside the engine that could send something no review made. */
function sendsBesideReview(src: string): string[] {
  const next = join(src, 'next') + sep;
  const found: string[] = [];
  for (const one of readdirSync(next, { recursive: true }) as string[]) {
    const file = join(next, one);
    const name = relative(src, file).split(sep).join('/');
    if (!/\.tsx?$/.test(name) || TEST.test(name) || ENGINE.test(name)) continue;
    const code = readFileSync(file, 'utf8');
    const live = name.startsWith('next/live/');
    const visit = (node: unknown, key = ''): void => {
      if (Array.isArray(node)) return node.forEach((item) => visit(item, key));
      if (typeof node !== 'object' || node === null) return;
      const at = node as Syntax & { name?: string; computed?: boolean };
      if (/^TS(Type|Interface)/.test(at.type ?? '')) return;
      const said = at.type === 'Identifier' ? at.name : key === 'property' && at.type === 'Literal' ? String(at.value) : undefined;
      if (said !== undefined && (SENDS.has(said) || (!live && BY_HAND.has(said))))
        found.push(`${name}:${code.slice(0, at.start ?? 0).split('\n').length} ${said}`);
      for (const [child, value] of Object.entries(at)) visit(value, child);
    };
    visit(parseSync(file, code).program);
  }
  return [...new Set(found)];
}

const planted: string[] = [];
function ground(files: Record<string, string>): string {
  const src = mkdtempSync(join(tmpdir(), 'wall-'));
  planted.push(src);
  for (const [name, code] of Object.entries(files)) {
    mkdirSync(dirname(join(src, name)), { recursive: true });
    writeFileSync(join(src, name), code);
  }
  return src;
}
afterEach(() => planted.splice(0).forEach((dir) => rmSync(dir, { recursive: true })));

describe('the clean ground', () => {
  // Catches: an old part, sheet or kit coming back into the new front, above all through a data file that happens to
  // import a drawing file three steps away: the bundle still builds and the page still opens, with old styles in it.
  it('reaches no old drawing, style file or kit, whatever file it comes through', () => {
    expect(oldBehind(SRC)).toEqual([]);
  });

  it('refuses each kind of old thing, also through a third file or a later import()', () => {
    const old = {
      'shared/ui.tsx': 'export const Button = () => null;',
      'app/redesign.css': '',
      'data/plain.ts': 'export const a = 1;',
      'data/drags.ts': "import { Button } from '../shared/ui';\nexport const b = Button;",
      'data/index.ts': "export * from './plain';\nexport * from './drags';",
    };
    const chains = (code: string) => oldBehind(ground({ ...old, 'next/live/a.ts': code }));
    expect(chains("import { Button } from '../../shared/ui';")).toEqual(['next/live/a.ts:1 -> shared/ui.tsx']);
    expect(chains("import '../../app/redesign.css';")).toEqual(['next/live/a.ts:1 -> app/redesign.css']);
    expect(chains("import { Badge } from '@intafaced/ui';")).toEqual(['next/live/a.ts:1 -> @intafaced/ui']);
    expect(chains("import '@intafaced/ui/lit/lit.css';")).toEqual(['next/live/a.ts:1 -> @intafaced/ui/lit/lit.css']);
    expect(chains("import { X } from 'lucide-react';")).toEqual(['next/live/a.ts:1 -> lucide-react']);
    expect(chains("import { b } from '../../data/drags';")).toEqual(['next/live/a.ts:1 -> data/drags.ts:1 -> shared/ui.tsx']);
    expect(chains("\nexport const c = () => import('../../data');")).toEqual([
      'next/live/a.ts:2 -> data/index.ts:2 -> data/drags.ts:1 -> shared/ui.tsx',
    ]);
    expect(chains('export const d = (x: string) => import(x);')).toEqual(['next/live/a.ts:1 -> (a path built from values)']);
  });

  it('lets in plain files, types from anywhere, and its own drawing and sheets', () => {
    const src = ground({
      'shared/ui.tsx': 'export type Tone = 1;\nexport const Button = () => null;',
      'data/plain.ts': "import { useMemo } from 'react';\nexport const a = useMemo;",
      'next/ui/desk/Desk.tsx':
        "import './desk.css';\nimport { a } from '../../../data/plain';\nexport const Desk = () => <p>{String(a)}</p>;",
      'next/ui/desk/desk.css': '',
      'next/plug.ts':
        "import type { Tone } from '../shared/ui';\nimport { type Tone as T } from '../shared/ui';\nexport type P = Tone | T;",
    });
    expect(oldBehind(src)).toEqual([]);
  });
});

describe('only what a review made can be sent', () => {
  // Catches: a screen that prepares or submits an order by itself, past the review, the hold and the one-order guarantee.
  it('nothing outside the engine names a way to prepare, sign or send', () => {
    expect(sendsBesideReview(SRC)).toEqual([]);
  });

  it('refuses each way round it, and lets a screen review and send', () => {
    const src = ground({
      'next/ui/a.ts': 'export const a = (v: any) => v.prepare({});',
      'next/ui/b.ts': "export const b = (v: any) => v['submit']('key');",
      'next/ui/c.ts': "import { createVenueActions as make } from '../../features/trade/plain';\nexport const c = make;",
      'next/ui/d.ts': "export const d = () => fetch('/api/v1/venue/submit');",
      'next/ui/e.ts': 'export const e = ({ moveTrigger }: any) => moveTrigger();',
      'next/live/reads.ts': "export const f = () => fetch('/api/v1/venue/markets');",
      'next/live/g.ts': 'export const g = (v: any) => v.submit();',
      'next/live/orders/engine.ts': 'export const h = (v: any) => v.submit();',
      'next/ui/i.tsx': 'export const i = (p: any) => <form onSubmit={() => p.review({}).then(p.send)}><button type="submit">Send</button></form>;',
    });
    expect(sendsBesideReview(src).sort()).toEqual([
      'next/live/g.ts:1 submit',
      'next/ui/a.ts:1 prepare',
      'next/ui/b.ts:1 submit',
      'next/ui/c.ts:1 createVenueActions',
      'next/ui/d.ts:1 fetch',
      'next/ui/e.ts:1 moveTrigger',
    ]);
  });
});
