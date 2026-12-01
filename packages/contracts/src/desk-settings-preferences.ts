/**
 * The account's desk settings (`trade.desk.settings`): the order defaults for each market kind the venue trades, and
 * the chart settings the desk already has, kept on the account so a second device opens the desk the same way.
 *
 * Stored through the identity preferences door (`preferences.get` / `preferences.set`, compare-and-set on `version`). A view
 * record only: it never places an order, changes a price or a balance, or is read by an authorisation. Every field is
 * optional, as in `ui.view`: a missing field means the person has not chosen, and the screen keeps its shipped default.
 * An unknown field is refused (every object is strict).
 */
import { z } from 'zod';
import { timeInForce, venueMarketSchema } from './trade-venue-door.js';

export const DESK_SETTINGS_NAMESPACE = 'trade.desk.settings' as const;

/** The unit a ticket's size is typed in: the base asset or the venue's contracts. */
export const SIZE_UNITS = ['base', 'contracts'] as const;
export const sizeUnitSchema = z.enum(SIZE_UNITS);
export type SizeUnit = z.infer<typeof sizeUnitSchema>;

/** The market kinds the venue trades (`venueMarketSchema.kind`). */
export const DESK_MARKET_KINDS = venueMarketSchema.shape.kind.options;
export type DeskMarketKind = (typeof DESK_MARKET_KINDS)[number];

/** The intervals the desk chart offers: the quick row first, then the ones under More. */
export const DESK_CHART_INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d', '3m', '30m', '2h', '6h', '12h', '1w'] as const;
export const DESK_CHART_MODES = ['candles', 'line'] as const;

/** One market kind's order defaults: the time in force a new order starts on and the unit its size is typed in. */
export const deskOrderDefaultsSchema = z.object({ timeInForce: timeInForce.optional(), sizeUnit: sizeUnitSchema.optional() }).strict();
export type DeskOrderDefaults = z.infer<typeof deskOrderDefaultsSchema>;

/** The chart's nine switches (symbol name, status line, scales, grid, order button, alert levels). */
export const deskChartSwitchesSchema = z
  .object({
    showName: z.boolean().optional(),
    showTime: z.boolean().optional(),
    showChange: z.boolean().optional(),
    priceScale: z.boolean().optional(),
    timeScale: z.boolean().optional(),
    logScale: z.boolean().optional(),
    gridLines: z.boolean().optional(),
    orderButton: z.boolean().optional(),
    alertLevels: z.boolean().optional(),
  })
  .strict();

/** The chart settings: the nine switches and the desk chart's interval and mode. No setting the chart lacks. */
export const deskChartSettingsSchema = deskChartSwitchesSchema
  .extend({ interval: z.enum(DESK_CHART_INTERVALS).optional(), mode: z.enum(DESK_CHART_MODES).optional() })
  .strict();
export type DeskChartSettings = z.infer<typeof deskChartSettingsSchema>;

export const deskSettingsValueSchema = z
  .object({
    orders: z.object({ perpetual: deskOrderDefaultsSchema.optional(), spot: deskOrderDefaultsSchema.optional() }).strict().optional(),
    chart: deskChartSettingsSchema.optional(),
  })
  .strict();
export type DeskSettingsValue = z.infer<typeof deskSettingsValueSchema>;

export const deskSettingsPreferenceSchema = z
  .object({ namespace: z.literal(DESK_SETTINGS_NAMESPACE), version: z.number().int(), value: deskSettingsValueSchema.nullable() })
  .strict();
export type DeskSettingsPreference = z.infer<typeof deskSettingsPreferenceSchema>;

/** The client request id of a write: a business key, one per (person, version read), as `uiViewRequestId`. */
export function deskSettingsRequestId(userId: string, ifVersion: number): string {
  return `desk-settings:${userId.toLowerCase()}:${ifVersion}`;
}
