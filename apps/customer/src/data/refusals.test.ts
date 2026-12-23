import { describe, expect, it } from 'vitest';
import { EXACT, PREFIXES, classifyRefusal } from './refusal-codes';
import { refusalCopy } from './refusals';

describe('classifyRefusal', () => {
  it("never says the account is held for the ledger's platform-wide pause (I-kyc-compliance-17, ENGINE FRZ-1)", () => {
    const sorted = [...Object.keys(EXACT), ...PREFIXES.map(([prefix]) => prefix)].filter((code) => code.startsWith('ledger.'));
    expect(sorted.length).toBeGreaterThan(0);
    const ledgerCodes = [...sorted, 'ledger.freeze', 'ledger.freeze_attributed', 'ledger.not_seen_before'];
    for (const code of ledgerCodes) expect(classifyRefusal(code), code).not.toBe('accountOnHold');
    expect(classifyRefusal('ledger.frozen')).toBe('platformPaused');
  });
});

describe('a money move whose answer was lost (#16089)', () => {
  // Catches: "Nothing was changed. Try again" for a move that may have gone through, so a customer sends twice; the kind is a valid string either way, so types and lint pass.
  it('never says nothing changed or to try again, and says where to look', () => {
    const lost = [
      ...Object.keys(EXACT).filter((code) => code.endsWith('_outcome_unknown')),
      'bank.ledger_outcome_unknown',
      'bank.global_outcome_unknown',
      'bank.bills_outcome_unknown',
      'pay.rail_outcome_unknown',
      'pay.ledger_outcome_unknown',
      'trade.market_outcome_unknown',
      'never.seen_outcome_unknown',
      'bank.partner_reply_lost',
    ];
    for (const code of lost) {
      const { title, body, action } = refusalCopy(code, { helpHref: '/help' });
      expect(`${title} ${body}`, code).not.toMatch(/nothing (was|has|is)|unchanged|again (in|later)|try again|can't be done/i);
      expect(title, code).toMatch(/checking whether/i);
      expect(body, code).toMatch(/don't send it again/i);
      expect(action, code).toEqual({ label: 'Open activity', href: '/money/activity' });
    }
  });
});
