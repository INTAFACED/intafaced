import { TIER_ORDER, type Principal } from '@intafaced/auth';
import { TradeError } from '../spot/types.js';

const TRADE_BOTS_VERIFICATION_ENV = 'TRADE_BOTS_VERIFICATION';
const TRADE_BOTS_VERIFICATION_LEVEL_ENV = 'TRADE_BOTS_VERIFICATION_LEVEL';

export type BotVerificationLevel = Exclude<Principal['tier'], 'none'>;
const LEVELS: readonly BotVerificationLevel[] = ['basic', 'full', 'institutional'];

export type BotVerificationPolicy = { readonly mode: 'off' } | { readonly mode: 'required'; readonly level: BotVerificationLevel | null };

export function loadBotVerificationPolicy(env: Record<string, string | undefined>): BotVerificationPolicy {
  const mode = env[TRADE_BOTS_VERIFICATION_ENV];
  if (mode === 'off') return { mode: 'off' };
  if (mode !== undefined && mode !== 'required') {
    throw new Error(`${TRADE_BOTS_VERIFICATION_ENV} must be "required" or "off" (got ${JSON.stringify(mode)}); refusing to boot`);
  }
  const raw = env[TRADE_BOTS_VERIFICATION_LEVEL_ENV]?.trim() ?? '';
  if (raw === '') return { mode: 'required', level: null };
  if (!(LEVELS as readonly string[]).includes(raw)) {
    throw new Error(
      `${TRADE_BOTS_VERIFICATION_LEVEL_ENV} must be one of ${LEVELS.join(', ')} (got ${JSON.stringify(raw)}); refusing to boot`,
    );
  }
  return { mode: 'required', level: raw as BotVerificationLevel };
}

export function assertBotVerification(policy: BotVerificationPolicy, tier: Principal['tier']): void {
  if (policy.mode === 'off') return;
  if (policy.level === null) {
    throw new TradeError('The verification level required for bots is not set', 'trade.bots_verification_level_not_set');
  }
  const have = TIER_ORDER[tier];
  if (typeof have !== 'number' || have < TIER_ORDER[policy.level]) {
    throw new TradeError(`Verification "${policy.level}" is required to create a bot`, 'trade.bots_verification_insufficient', {
      required: policy.level,
    });
  }
}
