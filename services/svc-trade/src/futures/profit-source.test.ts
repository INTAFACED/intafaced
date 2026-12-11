import { describe, expect, it } from 'vitest';
import { profitSourceFromConfig } from './profit-source.js';




describe('profitSourceFromConfig — refuse to boot rather than default', () => {


  it('throws when the named account is not the one the profit recipe draws from', () => {
    try {
      profitSourceFromConfig('house:insurance-fund:available');
      expect.unreachable('should have refused');
    } catch (err) {
      expect((err as Error).message).toContain('is not a bound');
      expect((err as Error).message).toContain('ledger recipe change');
      expect((err as Error).message).toContain('will not do on its own');
    }
  });

});


/**
 * ABSENCE AND ERROR ARE DIFFERENT ANSWERS.
 *
 * `profitSourceFromConfig` treats "nobody decided" and "somebody decided wrong"
 * identically — both throw — and `index.ts` called it at module scope. Since
 * `.env.example` ships the variable commented out and compose passes
 * `${TRADE_FUTURES_PROFIT_SOURCE:-}`, that made the ABSENT case a crash-loop of
 * the whole of svc-trade: spot, ticker, orderbook, balances, fees, positions
 * and the websocket feeds, over a futures payout pot.
 *
 * The optional constructor splits the two, and the split is narrow on purpose:
 * only ABSENCE becomes `null`. Everything the owner actually wrote is validated
 * exactly as strictly as before.
 */
