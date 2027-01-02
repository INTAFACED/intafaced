import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', module: 'trade' } as const;
/** Only the person changes or switches off a warning that stands. A program's key may switch one on where there is none. */
const WRITE = { caller: 'scope', scope: 'trade:write', keys: 'never', module: 'trade' } as const;
const TIGHTEN = { ...WRITE, keys: 'only_tighter' } as const;

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
const typed = z.string().max(64).optional().nullable();
const owner = z.string().max(64);
const symbol = z.string().min(3).max(64);

export const RISK_ALERT_KINDS = ['margin', 'margin_call', 'liquidation'] as const;

export const riskAlertSchema = z.object({
  sequence: z.number().int(),
  alertKey: z.string(),
  symbol: z.string(),
  kind: z.enum(RISK_ALERT_KINDS),
  asset: z.string(),
  level: decimal,
  marginWithResult: decimal,
  maintenance: decimal.nullable(),
  marginRatio: decimal.nullable(),
  asked: decimal.nullable(),
  at: z.string(),
});

const venueSchema = z.object({ id: z.string(), name: z.string(), test: z.boolean() });

export const riskAlertsViewSchema = z.object({
  venue: venueSchema,
  owner: z.string(),
  symbol: z.string(),
  asset: z.string(),
  position: z
    .object({
      marginWithResult: decimal,
      maintenance: decimal.nullable(),
      marginRatio: decimal.nullable(),
      asOf: z.string(),
    })
    .nullable(),
  setting: z
    .object({
      on: z.boolean(),
      marginLevel: decimal.nullable(),
      ratioLevel: decimal.nullable(),
      armed: z.object({ margin: z.boolean(), marginCall: z.boolean(), liquidation: z.boolean() }),
    })
    .nullable(),
  alerts: z.array(riskAlertSchema),
});

export const riskAlertListSchema = z.object({ venue: venueSchema, owner: z.string(), alerts: z.array(riskAlertSchema) });

const refuse = (map: Record<string, 'NOT_FOUND' | 'CONFLICT' | 'BAD_REQUEST' | 'FORBIDDEN' | 'SERVICE_UNAVAILABLE'>): Refusals =>
  Object.freeze(map);

const COMMON = {
  'trade.risk_alerts_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.risk_alerts_request_invalid': 'BAD_REQUEST',
} as const;

const OWNER = '0x1111111111111111111111111111111111111111';

export const RISK_ALERTS_GET = defineProcedure({
  ...base,
  name: 'trade.riskAlerts.get',
  kind: 'query',
  path: 'riskAlerts.get',
  access: READ,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner, symbol }),
  output: riskAlertsViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, symbol: 'BTC-PERP' } },
    { verdict: 'refuse', input: { owner: OWNER, symbol: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const RISK_ALERTS_SET = defineProcedure({
  ...base,
  name: 'trade.riskAlerts.set',
  kind: 'mutation',
  path: 'riskAlerts.set',
  access: TIGHTEN,
  refusals: refuse({
    ...COMMON,
    'trade.risk_alerts_field_invalid': 'BAD_REQUEST',
    'trade.risk_alerts_no_position': 'CONFLICT',
  }),
  input: z.object({ owner, symbol, marginLevel: typed, ratioLevel: typed }),
  output: riskAlertsViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, symbol: 'BTC-PERP', marginLevel: '100', ratioLevel: '50' } },
    { verdict: 'accept', input: { owner: OWNER, symbol: 'BTC-PERP' } },
    { verdict: 'refuse', input: { owner: OWNER, symbol: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const RISK_ALERTS_OFF = defineProcedure({
  ...base,
  name: 'trade.riskAlerts.off',
  kind: 'mutation',
  path: 'riskAlerts.off',
  access: WRITE,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner, symbol }),
  output: riskAlertsViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, symbol: 'BTC-PERP' } },
    { verdict: 'refuse', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});

export const RISK_ALERTS_LIST = defineProcedure({
  ...base,
  name: 'trade.riskAlerts.list',
  kind: 'query',
  path: 'riskAlerts.list',
  access: READ,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner }),
  output: riskAlertListSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: { owner: 7 } },
    { verdict: 'refuse', input: {} },
  ],
});
