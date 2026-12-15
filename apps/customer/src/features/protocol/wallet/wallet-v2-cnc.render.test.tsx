// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { walletCopy } from './copy';
import { WalletCard } from './wallet-home-parts';

const PROTOCOL_DIR = resolve(import.meta.dirname, '..');

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? cssFiles(join(dir, entry.name)) : entry.name.endsWith('.css') ? [join(dir, entry.name)] : [],
  );
}

describe('wallet V2 CNC titanium card and protocol CSS token hygiene (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: reintroducing unconditional TEST network text on the CNC black-titanium WalletCard or legacy --if-* tokens in protocol CSS.
  it('renders CNC black-titanium MetalCard surface without unconditional TEST network text and zero --if- tokens in protocol CSS (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const html = renderToStaticMarkup(
      <WalletCard
        view={{ address: '0x1234567890abcdef1234567890abcdef12345678', source: 'made', readable: true }}
        held={{
          state: 'read',
          asOf: '2026-12-14T10:00:00Z',
          coin: { symbol: 'USDC', token: null, amount: '4210.00', valueUsd: '4210.00' },
          gas: { symbol: 'ETH', token: null, amount: '0.042', valueUsd: '140.00' },
          others: [],
        }}
        backup="done"
        onOpen={() => undefined}
        t={walletCopy.forLocale('en').t}
      />,
    );
    expect(html).toContain('data-surface="cnc-titanium"');
    expect(html).toContain('app-metal');
    expect(html).not.toContain('TEST network');

    const oldTokenHits = cssFiles(PROTOCOL_DIR).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, index) => (/var\(\s*--if-/.test(line) ? [`${file}:${index + 1}`] : [])),
    );
    expect(oldTokenHits).toEqual([]);
  });
});
