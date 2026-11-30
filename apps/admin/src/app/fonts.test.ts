import { describe, expect, it, vi } from 'vitest';

// next/font's loaders run only inside `next build`. Here each one answers with the variable it was asked to publish,
// so the test sees exactly which fonts the console loads.
const published = vi.hoisted(() => [] as string[]);
vi.mock('next/font/google', () => {
  const loader = (options: { variable: string }) => {
    published.push(options.variable);
    return { className: `font${options.variable}`, variable: `publishes${options.variable}`, style: { fontFamily: options.variable } };
  };
  return { Inter: loader, JetBrains_Mono: loader };
});

const { FONT_ROLES, fontClassName } = await import('./fonts');

describe('the console draws only the fonts it loads', () => {
  it.each(Object.entries(FONT_ROLES))('%s starts with a font the console loads and publishes on <html>', (role, stack) => {
    const first = stack.match(/^var\((--[\w-]+)\)/)?.[1];
    expect(first, `${role} starts with "${stack.split(',')[0]}", a font the console never loads`).toBeDefined();
    expect(published).toContain(first);
    expect(fontClassName.split(' ')).toContain(`publishes${first}`);
  });

  it('sets every kit font role the console styles use', () => {
    expect(Object.keys(FONT_ROLES).sort()).toEqual(['--if-font-body', '--if-font-display', '--if-font-mono']);
  });
});
