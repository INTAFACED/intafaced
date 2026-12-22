import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../session';
import { Quant } from './Quant';

const api = {
  query: vi.fn(() => new Promise(() => undefined)),
  mutate: vi.fn(() => new Promise(() => undefined)),
  call: vi.fn(() => new Promise(() => undefined)),
  canWrite: () => true,
};

const render = () => {
  vi.stubGlobal('location', {
    pathname: '/quant/backtest',
    search: '',
    hash: '',
    origin: 'https://app.test',
    href: 'https://app.test/quant/backtest',
  });
  const html = renderToStaticMarkup(
    <TestSessionProvider value={{ api, userId: 'a0000000-0000-4000-8000-000000000001', session: null }}>
      <Quant mode="backtest" />
    </TestSessionProvider>,
  );
  vi.unstubAllGlobals();
  return html;
};

describe('Quant Backtest form', () => {
  it('with no local draft it points to Studio instead of a free-text Strategy ID', () => {
    const html = render();
    expect(html).toContain('Create a strategy in Studio first');
    expect(html).toContain('href="/quant/studio"');
    expect(html).not.toContain('Strategy ID');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>.*?Review historical analysis/);
    expect(html).toContain('Choose a strategy draft');
    expect(html).not.toContain('whole strategy');
    expect(html).toContain('It does not run your strategy.');
  });
});
