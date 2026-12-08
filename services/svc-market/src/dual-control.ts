/**
 * Operator vendor-vet dual-control. Missing/same confirm refuses.
 * Ledger freeze and edge kill-switch mutate already require two distinct operators;
 * one-operator vet at this door is the same lie as one-operator freeze.
 * Confirmer is a named identity on the body — the market does not invent a second caller.
 */
const MISSING_OPERATOR = 'missing_operator' as const;

export class DualControlError extends Error {
  readonly code = MISSING_OPERATOR;
  constructor(message: string) {
    super(message);
    this.name = 'DualControlError';
  }
}
