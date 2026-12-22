import { describe, expect, it } from 'vitest';
import { agentHeldAction } from './agent-key-hold.js';

describe('agentHeldAction (J-developer-15 #6)', () => {
  it('holds nothing but the bank and card door', () => {
    expect(agentHeldAction('/api/v1/account/balance')).toBeUndefined();
    expect(agentHeldAction('/api/pay/trpc/workItems.list')).toBeUndefined();
    expect(agentHeldAction('/api/trade/trpc/settlement.payout')).toBeUndefined();
  });

  it('holds every call to the bank and card door, whatever its spelling (J-agents-21 #9)', () => {
    expect(agentHeldAction('/api/bank/trpc/cards.threeDS.answer')).toBe('bank.call');
    expect(agentHeldAction('/api/bank/trpc/spaces.list')).toBe('bank.call');
    expect(agentHeldAction('/api/bank/trpc/transfers.create,spaces.list')).toBe('bank.call');
    expect(agentHeldAction('/API/Bank/trpc/transfers.create')).toBe('bank.call');
    expect(agentHeldAction('/api//bank/trpc/transfers.create')).toBe('bank.call');
    expect(agentHeldAction('/api/bank')).toBe('bank.call');
    expect(agentHeldAction('/api/banking/x')).toBeUndefined();
    expect(agentHeldAction('/api/v1/venue/agent/orders')).toBeUndefined();
  });
});
