import { defineProcedure } from './procedure.js';
import { supportChartsLookupInputSchema, supportChartsLookupSchema } from './support-charts-lookup.js';

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

export const SUPPORT_TICKET_CHARTS_LOOKUP = defineProcedure({
  ...base,
  name: 'support.ticketChartsLookup',
  kind: 'query',
  path: 'ticketChartsLookup',
  access: { caller: 'scope', scope: 'support:ops' },
  refusals: {},
  input: supportChartsLookupInputSchema,
  output: supportChartsLookupSchema,
  outputChecks: {
    desk_workspace_holds: { at: 'output.layouts|0.items[].desk|0', says: 'each widget once; a linked panel is on the desk' },
    desk_links_hold: {
      at: ['output.layouts|0.items[].desk|0.links', 'output.layouts|0.items[].desk|1.links'],
      says: "each member's group carries a market; each group has a member",
    },
    desk_panels_hold: {
      at: 'output.layouts|0.items[].desk|1',
      says: 'each panel id once, a linked panel is on the desk, and no two panels on one cell',
    },
    desk_panel_settings_fit: {
      at: 'output.layouts|0.items[].desk|1.panels[].settings',
      says: 'settings stay under 4096 characters as JSON',
    },
    desk_panel_on_grid: { at: 'output.layouts|0.items[].desk|1.panels[].grid', says: 'the panel sits inside the grid columns and rows' },
  },
  samples: [
    { verdict: 'accept', input: { ticketId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
