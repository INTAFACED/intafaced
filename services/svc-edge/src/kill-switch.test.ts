import { afterEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { KillSwitchState } from './kill-switch.js';

const OPERATOR = '11111111-1111-4111-8111-111111111111';
const ownedDirectories: string[] = [];
afterEach(() => {
  for (const directory of ownedDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const WHY = 'incident 2026-07-30, book quoting stale prices';

/**
 * THE OTHER HALF OF THE SAME BUG, and the one that failed in the trapping
 * direction.
 *
 * `svc-trade` serves cancels twice: `orders.cancel` over tRPC, and the CCXT REST
 * contract every ccxt client actually calls. The tRPC rule was the entire escape
 * hatch, so `DELETE /api/v1/orders/:id` had no procedure, fell through to "an
 * unknown shape is a commitment", and was refused. A halted market would have
 * left users holding open orders with no way to close them — the precise outcome
 * the asymmetry exists to prevent.
 */
describe('a killed market still lets users out through the REST contract', () => {
  const state = () => {
    const s = new KillSwitchState();
    s.set('trade', true, OPERATOR, WHY);
    return s;
  };

  it('allows cancelling one futures order so a kill does not trap it (#10017)', () => {
    expect(state().decide('/api/v1/futures/orders/8f3c1d2e-0000-4000-8000-000000000042', 'DELETE')).toMatchObject({
      module: 'trade',
      refused: false,
      reason: 'lets-the-user-out',
    });
    // Placing a futures order, split or not, is still new risk.
    expect(state().decide('/api/v1/futures/orders', 'POST')).toMatchObject({ refused: true, reason: 'module-killed' });
    expect(state().decide('/api/v1/futures/orders/split', 'POST')).toMatchObject({ refused: true, reason: 'module-killed' });
  });
});
