import { describe, expect, it } from 'vitest';
import { historyRefusal } from './OrderHistory';
import { bpsPercent } from './OrderReceipt';
import { orderHistoryCopy } from './order-history-copy';

const { t } = orderHistoryCopy.forLocale('en');
const refused = (message: string, code = 'BAD_REQUEST') => ({ ok: false as const, reason: 'error' as const, message, code });

describe('order history refusals', () => {
  it('names an unset owner value and leaves any other refusal to the shared failure', () => {
    expect(historyRefusal(refused('p2p.config_unset: P2P_EXPORT_MAX_ROWS'), t, (iso) => iso)).toBe(
      'This needs a setting the operator has left blank: P2P_EXPORT_MAX_ROWS.',
    );
    expect(historyRefusal(refused('p2p.trade_not_found'), t, (iso) => iso)).toBeNull();
  });
});

describe('bpsPercent', () => {
  it('writes basis points as an exact percent', () => {
    expect(bpsPercent(0)).toBe('0');
    expect(bpsPercent(25)).toBe('0.25');
    expect(bpsPercent(150)).toBe('1.5');
    expect(bpsPercent(1000)).toBe('10');
  });
});
