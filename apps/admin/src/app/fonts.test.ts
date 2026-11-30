import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// next/font's loaders run only inside `next build`. Here each one answers with a class named after the variable it
// publishes, so the rendered <html> shows exactly which fonts the console loads.
const published = vi.hoisted(() => [] as string[]);
vi.mock('next/font/google', () => {
  const loader = (options: { variable: string }) => {
    published.push(options.variable);
    return { className: `font${options.variable}`, variable: `publishes${options.variable}`, style: { fontFamily: options.variable } };
  };
  return { Inter: loader, JetBrains_Mono: loader };
});

const { default: RootLayout } = await import('./layout');

/** The console's <html> as served: its classes and the CSS variables its style attribute sets. */
function servedRoot() {
  const html = renderToStaticMarkup(createElement(RootLayout, null, 'page')).match(/<html[^>]*>/)?.[0] ?? '';
  const classes = (html.match(/class="([^"]*)"/)?.[1] ?? '').split(' ');
  const style = (html.match(/style="([^"]*)"/)?.[1] ?? '').replaceAll('&#x27;', "'").replaceAll('&quot;', '"');
  const vars = new Map(
    style
      .split(';')
      .map((decl) => decl.split(/:(.*)/s).map((part) => part.trim()))
      .filter(([name]) => name?.startsWith('--'))
      .map(([name, value]) => [name!, value ?? ''] as const),
  );
  return { classes, vars };
}

describe('the console draws only the fonts it loads', () => {
  const { classes, vars } = servedRoot();

  it.each(['--if-font-body', '--if-font-display', '--if-font-mono'])(
    '%s starts with a font the console loads and publishes on <html>',
    (role) => {
      const stack = vars.get(role);
      expect(
        stack,
        `<html> sets no ${role}, so the shared tokens.css stack applies, whose first font the console never loads`,
      ).toBeDefined();
      const first = stack!.match(/^var\((--[\w-]+)\)/)?.[1];
      expect(first, `${role} starts with "${stack!.split(',')[0]}", a font the console never loads`).toBeDefined();
      expect(published).toContain(first);
      expect(classes).toContain(`publishes${first}`);
    },
  );
});
