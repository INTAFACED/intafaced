import {
  TICKET_DEFAULTS_NAMESPACE,
  ticketDefaultsValueSchema,
  type TicketDefaultsValue,
} from '@intafaced/contracts/desk-settings-preferences';
import { PREFERENCES_VALUE_INVALID } from './trade-views.js';

export { TICKET_DEFAULTS_NAMESPACE };
export type { TicketDefaultsValue };

export function parseTicketDefaults(value: unknown): TicketDefaultsValue {
  const parsed = ticketDefaultsValueSchema.safeParse(value);
  if (!parsed.success) throw Object.assign(new Error(PREFERENCES_VALUE_INVALID), { code: PREFERENCES_VALUE_INVALID });
  return parsed.data;
}
