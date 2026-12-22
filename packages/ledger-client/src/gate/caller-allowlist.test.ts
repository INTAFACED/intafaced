import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEDGER_POST_ALLOWLIST } from './caller-allowlist.js';

/** A recipe of the custodial layer whose caller waits in git until its feature comes back. */
const WAITS_IN_GIT = 'before-purge-2026-12-22:';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');

describe('ledger post allowlist cites real callers', () => {
  it('every grant file calls that recipe', () => {
    for (const grants of Object.values(LEDGER_POST_ALLOWLIST)) {
      for (const [recipe, grant] of Object.entries(grants)) {
        const cite = grant.cite;
        if (cite.startsWith(WAITS_IN_GIT)) continue;
        const text = readFileSync(join(ROOT, cite), 'utf8');
        const variant = `Recipe::${recipe.charAt(0).toUpperCase()}${recipe.slice(1)}`;
        const rust =
          cite.endsWith('.rs') &&
          ((text.includes('post_recipe(') && (text.includes(`"${recipe}"`) || text.includes(variant))) ||
            wrapperCalls(text, crateWrappers(cite.split('/').slice(0, 2).join('/'))).includes(recipe));
        if (!rust) expect(text, cite).toMatch(new RegExp('recipes\\.' + recipe + "\\(|\\{\\s*recipe:\\s*'" + recipe + "'"));
      }
    }
  });
});

function crateWrappers(crate: string): string[] {
  const src = join(ROOT, crate, 'src');
  if (!existsSync(src)) return [];
  const names = rustSources(src).flatMap((file) => {
    const text = readFileSync(file, 'utf8').split('#[cfg(test)]')[0] ?? '';
    if (!/\.post_recipe\(/.test(text)) return [];
    return [...text.matchAll(/\bfn\s+([a-z_][a-z0-9_]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/g)]
      .filter((m) => /\brecipe\s*:\s*&str\b/.test(m[2] ?? ''))
      .map((m) => m[1] ?? '');
  });
  return [...new Set(names)].filter(Boolean);
}

function wrapperCalls(text: string, wrappers: string[]): string[] {
  if (wrappers.length === 0) return [];
  const live = text.split('#[cfg(test)]')[0] ?? '';
  const call = new RegExp(`(?<![.\\w])(?:${wrappers.join('|')})\\s*\\(([^;]*)`, 'g');
  return [...live.matchAll(call)].flatMap((m) => [...(m[1] ?? '').matchAll(/"([A-Za-z][A-Za-z0-9_]*)"/g)].map((x) => x[1] ?? ''));
}

function rustSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return rustSources(path);
    return entry.name.endsWith('.rs') ? [path] : [];
  });
}
