import { describe, expect, it } from 'vitest';
import { agentHeldAction } from './agent-key-hold.js';

describe('agentHeldAction (J-developer-15 #6)', () => {
  it('holds a payout and a refund, alone or inside a tRPC batch, encoded or not', () => {
    expect(agentHeldAction('POST', '/api/pay/trpc/settlement.payout')).toBe('pay.payout');
    expect(agentHeldAction('post', '/api/pay/trpc/payment.refund')).toBe('pay.refund');
    expect(agentHeldAction('POST', '/api/pay/trpc/payment.get,settlement.payout')).toBe('pay.payout');
    expect(agentHeldAction('POST', '/api/pay/trpc/payment.get%2Csettlement.payout')).toBe('pay.payout');
  });

  it('holds nothing else: reads, other procedures, other services', () => {
    expect(agentHeldAction('GET', '/api/pay/trpc/settlement.payout')).toBeUndefined();
    expect(agentHeldAction('POST', '/api/pay/trpc/settlement.payoutPreview')).toBeUndefined();
    expect(agentHeldAction('POST', '/api/pay/trpc/settlement.run')).toBeUndefined();
    expect(agentHeldAction('GET', '/api/v1/account/balance')).toBeUndefined();
    expect(agentHeldAction('POST', '/api/trade/trpc/settlement.payout')).toBeUndefined();
  });

  it('holds every call to the bank and card door, whatever its method or spelling (J-agents-21 #9)', () => {
    expect(agentHeldAction('POST', '/api/bank/trpc/cards.threeDS.answer')).toBe('bank.call');
    expect(agentHeldAction('GET', '/api/bank/trpc/spaces.list')).toBe('bank.call');
    expect(agentHeldAction('POST', '/api/bank/trpc/transfers.create,spaces.list')).toBe('bank.call');
    expect(agentHeldAction('POST', '/API/Bank/trpc/transfers.create')).toBe('bank.call');
    expect(agentHeldAction('POST', '/api//bank/trpc/transfers.create')).toBe('bank.call');
    expect(agentHeldAction('GET', '/api/bank')).toBe('bank.call');
    expect(agentHeldAction('GET', '/api/banking/x')).toBeUndefined();
    expect(agentHeldAction('POST', '/api/v1/venue/agent/orders')).toBeUndefined();
  });

  it('holds a path it cannot decode', () => {
    expect(agentHeldAction('POST', '/api/pay/trpc/%E0%A4%A')).toBe('pay.payout');
  });
});



