import { z } from 'zod';

export const UI_VIEW_NAMESPACE = 'ui.view' as const;

export const UI_LAYOUT_MODES = ['simple', 'pro'] as const;
export const UI_THEMES = ['dark', 'light', 'system'] as const;
export const UI_DISPLAY_CURRENCIES = ['USD', 'BTC', 'EUR', 'GBP'] as const;
export type UiDisplayCurrency = (typeof UI_DISPLAY_CURRENCIES)[number];

export const UI_ACTIVE_PROFILE_PATTERN = /^(personal|business:[A-Za-z0-9][A-Za-z0-9_-]{0,63})$/;

export const uiViewValueSchema = z
  .object({
    layoutMode: z.enum(UI_LAYOUT_MODES).optional(),
    hideBalances: z.boolean().optional(),
    displayCurrency: z.enum(UI_DISPLAY_CURRENCIES).optional(),
    theme: z.enum(UI_THEMES).optional(),
    activeProfile: z.string().regex(UI_ACTIVE_PROFILE_PATTERN).optional(),
    accessibleColours: z.boolean().optional(),
    sounds: z.object({ loading: z.boolean().optional(), trading: z.boolean().optional() }).strict().optional(),
    deskKeys: z.boolean().optional(),
  })
  .strict();
export type UiViewValue = z.infer<typeof uiViewValueSchema>;

export const uiViewPreferenceSchema = z
  .object({ namespace: z.literal(UI_VIEW_NAMESPACE), version: z.number().int(), value: uiViewValueSchema.nullable() })
  .strict();
export type UiViewPreference = z.infer<typeof uiViewPreferenceSchema>;

export function uiViewRequestId(userId: string, ifVersion: number): string {
  return `ui-view:${userId.toLowerCase()}:${ifVersion}`;
}
