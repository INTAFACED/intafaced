import { readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CardSandboxAdapter } from './card-sandbox.js';

/**
 * pay.gateway card / issuer residual — Class X refuse pin.
 *
 * Phase A IN: existing `card-sandbox` + live-only posture refuse.
 * Does NOT invent an issuer, live acquirer, or card-live adapter.
 * Crypto invoice-and-watch is a different pin. Tracker stays not-done.
 */

const RAILS_DIR = dirname(fileURLToPath(import.meta.url));


describe('card gateway stays Class X refuse — no invented issuer', () => {




  it('rails layer has no invented live card / issuer adapter file', async () => {
    const names = readdirSync(RAILS_DIR).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts'));
    expect(names).not.toContain('card-live.ts');
    expect(names).not.toContain('card-issuer.ts');
    expect(names).not.toContain('issuer.ts');
    expect(names.filter((n) => /issuer|card-live|live-acquirer/i.test(n))).toEqual([]);

    // The rails entry hands out the sandbox card rail and no live card, issuer or acquirer adapter.
    const rails = await import('./index.js');
    expect(rails.CardSandboxAdapter).toBe(CardSandboxAdapter);
    expect(Object.keys(rails).filter((name) => /card-?live|issuer|live-?acquirer/i.test(name))).toEqual([]);
  });
});
