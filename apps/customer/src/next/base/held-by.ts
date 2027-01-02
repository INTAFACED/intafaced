/** The rules of their own whose work is told afterwards (`live/lines/held-back.ts`), by what our service and the app call them (`OWN_RULE`). */
export type HeldBy = 'dayLoss' | 'done';
const RULES: Readonly<Record<string, HeldBy>> = { 'trade.daily_loss_limit_reached': 'dayLoss', 'trade.trading_done': 'done' };
export const heldBy = (code: string | undefined): HeldBy | null => (code !== undefined && Object.hasOwn(RULES, code) ? RULES[code]! : null);
