// @vitest-environment happy-dom
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import NotFound from '../app/NotFound';

const here = dirname(fileURLToPath(import.meta.url));
const customerRoot = join(here, '../..');
const indexHtml = readFileSync(join(customerRoot, 'index.html'), 'utf8');
const sharedHarnessCss = readFileSync(join(here, 'harness/harness-tokens.css'), 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe('CSS deduplication and global laptop key rule (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: copy-pasted harness-tokens.css files returning under apps/customer/src/features/.
  it('consolidates all 11 feature harnesses onto one shared harness-tokens.css (project-state decision PR #4936)', () => {
    const featureCopies = walk(join(customerRoot, 'src/features')).filter((f) => f.endsWith('/harness/harness-tokens.css'));
    expect(featureCopies).toEqual([]);
    expect(existsSync(join(here, 'harness/harness-tokens.css'))).toBe(true);
    expect(sharedHarnessCss).toContain('.harness-bar');
    expect(sharedHarnessCss).toContain('var(--lit-page)');
  });

  // Catches: duplicated .app-* component styles bloating inline CSS in index.html again.
  it('keeps apps/customer/index.html inline CSS minimal with V2 #050708 dark boot paint and zero duplicated .app-heropanel/.app-skel blocks (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const styleMatch = /<style>([\s\S]*?)<\/style>/.exec(indexHtml);
    expect(styleMatch).not.toBeNull();
    const nonEmptyLines = styleMatch![1]!.split('\n').filter((l) => l.trim().length > 0);
    expect(nonEmptyLines.length).toBeLessThan(140);
    expect(styleMatch![1]).not.toContain('#boot-frame .app-heropanel');
    expect(styleMatch![1]).not.toContain('#boot-frame .app-skel');
    expect(indexHtml).toContain('content="#050708"');
  });

  // Catches: per-screen JS viewport branching in NotFound demoting the primary key instead of letting global APP laptop CSS handle it.
  it('keeps NotFound primary key as app-key--lime on laptop viewports so global APP CSS controls grey-out (project-state decision PR #4936)', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    try {
      const markup = renderToStaticMarkup(<NotFound path="/missing" />);
      expect(markup).toContain('app-key--lime');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
