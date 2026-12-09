// Reset settings, for the whole desk: every field of the desk settings record is either put back or kept, by name, and what is kept is
// the drawings alone; a field in neither list fails here, so a field added later can't slip past Reset unseen.
import { describe, expect, it } from 'vitest';
import { deskChartPanelSchema, deskChartSettingsSchema, deskSettingsValueSchema } from '@intafaced/contracts/desk-settings-preferences';
import { CHART_RESET_PLAN, DESK_RESET_PLAN, PANEL_RESET_PLAN } from './desk-reset';

const sorted = (keys: Iterable<string>) => [...keys].sort();

describe('Reset desk names every field of the record', () => {
  it.each([
    ['the record', deskSettingsValueSchema.shape, DESK_RESET_PLAN],
    ['the chart', deskChartSettingsSchema.shape, CHART_RESET_PLAN],
    ['one chart’s own', deskChartPanelSchema.shape, PANEL_RESET_PLAN],
  ] as const)('%s: each field is reset or kept, none in neither', (_name, shape, plan) => {
    expect(sorted(Object.keys(plan))).toEqual(sorted(Object.keys(shape)));
  });
});
