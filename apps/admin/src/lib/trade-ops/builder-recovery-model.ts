import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { TRADE_BUILDER_RECOVERY } from '@intafaced/contracts/trade-builder-mode-procedures';

export type BuilderRecoveryView = ProcedureOutput<typeof TRADE_BUILDER_RECOVERY>;

export const NO_RECOVERY_WARNING = 'No recovery recorded: a lost passkey loses the fees';
