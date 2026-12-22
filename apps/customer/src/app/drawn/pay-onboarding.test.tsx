// @vitest-environment happy-dom
import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { renderPart } from './harness';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.useFakeTimers({ toFake: ['Date'] });

const sweepRoutes = (): string[] =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import { sweepRoutes } from '../../tooling/ci/look-gate/rooms.mjs'; console.log(JSON.stringify(sweepRoutes()))",
      ],
      { encoding: 'utf8' },
    ),
  );

const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
const tabs = (html: string) => {
  const start = html.indexOf('data-testid="plo-tabs"');
  return html.slice(start, html.indexOf('data-testid="pp"', start));
};
const count = (html: string, id: string) => html.split(`data-testid="${id}"`).length - 1;

describe('look gate TEST account on Pay business onboarding (#10301)', () => {
  it('includes /pay/onboarding in sweepRoutes so the look gate photographs it', () => {
    expect(sweepRoutes()).toContain('/pay/onboarding');
  });

  it('draws /pay/onboarding on its first setup step with only Open a business account in the business menu', async () => {
    const html = await renderPart({ name: '/pay/onboarding', route: '/pay/onboarding' });
    const nav = tabs(html);
    expect(nav).toContain('Open a business account');
    expect(hrefs(nav)).toEqual(['/pay/onboarding']);
    expect(nav).not.toContain('plo-subtabs');
    expect(html).toContain('Set up your account');
    expect(html).toContain('Business details');
    expect(html).toContain('Start with your business details');
    expect(html).toContain('href="/pay/onboarding/business"');
    expect(html).not.toMatch(/We could not connect|You don’t have access|does not have access|Try again/);
  }, 60_000);

  it('draws /pay/merchant as a personal account with no business rooms in the menu', async () => {
    const html = await renderPart({ name: '/pay/merchant', route: '/pay/merchant' });
    const nav = tabs(html);
    expect(nav).toContain('Open a business account');
    expect(hrefs(nav)).toEqual(['/pay/onboarding']);
    expect(nav).not.toContain('plo-subtabs');
    expect(html).toContain('No business account yet');
    expect(html).toContain('href="/pay/onboarding"');
    expect(html).not.toMatch(/We could not connect|Try again/);
  }, 60_000);

  // Catches: the desktop drawing the business menu with only one entry, when the phone still needs it.
  it('draws the one-entry business menu only on the phone, and both pages of /pay/merchant', async () => {
    const html = await renderPart({ name: '/pay/merchant', route: '/pay/merchant' });
    expect(count(html, 'pp')).toBe(2);
    expect(count(html, 'plo-tabs')).toBe(1);
    expect(html.indexOf('data-testid="plo-tabs"')).toBeGreaterThan(html.indexOf('data-testid="pp"'));
  }, 60_000);
});
