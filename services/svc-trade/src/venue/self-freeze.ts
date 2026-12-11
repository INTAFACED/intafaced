import type { Principal } from '@intafaced/auth';
import { AccountFreezeUnavailable, type AccountFreezeRead } from '../quant/live-run/ports.js';
import { AgentAccountError } from './agent-account.js';

const SELF_FROZEN_CODE = 'trade.account_frozen_self';
const SELF_FREEZE_UNAVAILABLE_CODE = 'trade.freeze_unavailable';

function selfFrozenMessage(action: string): string {
  return `you froze this account, so ${action} is refused: INTAFACED gives no agent permission to act for you while the freeze is on. Your funds stay in your own wallet and venue account, which only your wallet controls.`;
}

export async function assertNotSelfFrozen(freeze: AccountFreezeRead | null, userId: string, action: string): Promise<void> {
  if (!freeze) {
    throw new AgentAccountError(
      SELF_FREEZE_UNAVAILABLE_CODE,
      `the account freeze can't be read on this deployment, so ${action} is refused; nothing changed`,
      503,
    );
  }
  let frozen: boolean;
  try {
    frozen = await freeze.frozen(userId);
  } catch (error) {
    if (!(error instanceof AccountFreezeUnavailable)) throw error;
    throw new AgentAccountError(
      SELF_FREEZE_UNAVAILABLE_CODE,
      `the account freeze could not be read just now, so ${action} is refused; nothing changed`,
      503,
    );
  }
  if (frozen) throw new AgentAccountError(SELF_FROZEN_CODE, selfFrozenMessage(action), 423);
}

export function freezePrincipal(userId: string, tier: Principal['tier']): Principal {
  return {
    sub: userId,
    userId,
    sid: `self-freeze:${userId}`,
    scopes: ['trade:read', 'trade:write'],
    tier,
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
}
