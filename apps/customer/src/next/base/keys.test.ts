// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { minify, minifySync, parseSync } from 'vite';
import { describe, expect, it } from 'vitest';
import { HELD, isApple, keyboard } from './keys';

const NEXT = fileURLToPath(new URL('..', import.meta.url));
/** What only stands on a Mac's keyboard, and what only Apple calls its own way in. */
const APPLE = /[⌘⌥⇧⌃⌫⏎↵]|\bcmd\b|touch id|face id/i;

/** An escape that can hide one of them from a look at the code as it stands: `'\u2318'`, `'c\md'`, `'\ncmd'`. */
const HIDES = /\\(?:[ux \r\n]|[^bfnrtv0dsw\W]|[bfnrtv0][a-z])|[a-z ]\\[dsw]|\\[dsw][a-z ]/i;

/**
 * The code as the parser's own printer writes it, without its comments. It refuses what `parse` refuses, for a fifth of the time, because nobody
 * writes out the syntax tree.
 */
const PRINT = { compress: false, mangle: false, codegen: { removeWhitespace: false } } as const;

/** The words of a file that somebody can read: its strings and its text, never its comments. */
function wordsOf(code: string, file: string, printed?: ReturnType<typeof minifySync>): string[] {
  if (file.endsWith('.css')) return code.replace(/\/\*[\s\S]*?\*\//g, '').match(/content:[^;}]*/g) ?? [];
  const { code: text, errors } = printed ?? minifySync(file, code, PRINT);
  if (errors.length > 0) throw new Error(`${file}: ${errors[0]!.message}`);
  // Making and walking the tree is nearly all of the time, and most files have no such sign in them.
  if (!APPLE.test(text) && !HIDES.test(text)) return [];
  const found: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== 'object' || node === null) return;
    const { type, value } = node as { type?: string; value?: unknown };
    if ((type === 'Literal' || type === 'JSXText') && typeof value === 'string') found.push(value);
    if (type === 'TemplateElement') found.push((value as { cooked?: string }).cooked ?? '');
    Object.values(node).forEach(visit);
  };
  visit(parseSync(file, code).program);
  return found;
}
const byHand = (code: string, file: string, printed?: ReturnType<typeof minifySync>) =>
  wordsOf(code, file, printed).filter((words) => APPLE.test(words));

describe('the keys as they are printed on this keyboard', () => {
  it('a Mac, an iPhone and an iPad read their own signs, every other machine reads words', () => {
    for (const platform of ['MacIntel', 'macOS', 'iPhone', 'iPad']) expect(isApple({ platform }), platform).toBe(true);
    for (const platform of ['Win32', 'Windows', 'Linux x86_64', 'Android', '']) expect(isApple({ platform }), platform).toBe(false);
    // What Chrome says about itself counts before the older field, and nothing at all is no Mac.
    expect(isApple({ platform: 'MacIntel', userAgentData: { platform: 'Windows' } })).toBe(false);
    expect(isApple(null)).toBe(false);
  });

  it.each([
    [true, ['⌘ K', '⌘K', '⌘↵', '⌥ ⇧ Z', '⌘ K or /', '⌘+/', '⌘ /', '⇧ B', '⇧ ↑ ↓', '⌘', 'K', '⌘ or Ctrl']],
    [
      false,
      ['Ctrl K', 'Ctrl K', 'Ctrl Enter', 'Alt Shift Z', 'Ctrl K or /', 'Ctrl+/', 'Ctrl /', 'Shift B', 'Shift ↑ ↓', 'Ctrl', 'K', 'Ctrl'],
    ],
  ])('apple %s', (apple, said) => {
    const { keys, saved, listed, cap, MOD_WORDS } = keyboard(apple);
    expect([
      keys('mod K'),
      keys('mod+K'),
      keys('mod+enter'),
      keys('alt shift Z'),
      keys('mod K or /'),
      saved(HELD + '/'),
      listed(HELD + '/'),
      listed('Shift+B'),
      listed('Shift + ↑ ↓'),
      cap('mod'),
      cap('k'),
      MOD_WORDS,
    ]).toEqual(said);
  });

  // Catches: a Mac's key written into a screen, which nobody finds on the keyboard of a Windows PC.
  it('no screen writes a key by hand', async () => {
    const files = (readdirSync(NEXT, { recursive: true }) as string[]).filter(
      (one) => /\.(tsx?|css)$/.test(one) && !/\.test\.tsx?$/.test(one) && one !== join('base', 'keys.ts'),
    );
    expect(files.length).toBeGreaterThan(200);
    // Read side by side, on the parser's own threads.
    const read = await Promise.all(
      files.map(async (one) => {
        const code = readFileSync(join(NEXT, one), 'utf8');
        return { one, code, printed: one.endsWith('.css') ? undefined : await minify(one, code, PRINT) };
      }),
    );
    const found = read.flatMap(({ one, code, printed }) => byHand(code, one, printed).map((words) => `${one}: ${words.trim()}`));
    expect(found).toEqual([]);
    // A planted one is caught, and a comment is not.
    expect(byHand('/* ⌘K */ const a = <kbd>⌥ Z</kbd>, b = `⌘ ${a}`, c = "Use Touch ID"; // ↵', 'a.tsx')).toHaveLength(3);
    expect(byHand("/* ⌘ */ i::after{content:'⌘'}", 'a.css')).toHaveLength(1);
  });
});
