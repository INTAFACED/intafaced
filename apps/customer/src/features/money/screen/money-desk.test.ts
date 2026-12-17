import { describe, expect, it } from 'vitest';

const sheets = import.meta.glob<string>('../**/*.css', { query: '?raw', import: 'default', eager: true });

describe('Money draws on the desk kit only', () => {
  it('never caps a column of the Assets page, so Movers shows whole when scrolled to (J-portfolio-01 #7)', () => {
    expect(Object.keys(sheets).length).toBeGreaterThan(0);
    const css = Object.values(sheets)
      .join('\n')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/lt-page-(?:grid|col)/);
  });
});
