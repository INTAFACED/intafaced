import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const DEVELOPER_HOSTS_PATH = '/developer-portal/hosts';
const DEVELOPER_DATA_TERMS_PATH = '/developer-portal/data-terms';
const DEVELOPER_REGIONAL_RULE_PATH = '/developer-portal/regional-rule';
const DEVELOPER_BOT_POLICY_PATH = '/developer-portal/bot-policy';
const DEVELOPER_STREAM_HOSTS_PATH = '/developer-portal/stream-hosts';

const DEVELOPER_PROTOCOLS = ['rest', 'websocket', 'fix'] as const;
const DEVELOPER_ENVIRONMENTS = ['production', 'sandbox', 'regional'] as const;
const STREAM_ENDPOINTS = ['public', 'private', 'business'] as const;
const STREAM_HOST_ROLES = ['primary', 'failover'] as const;
const DATA_PRODUCTS = ['ticker', 'depth_l1', 'depth_l2', 'candles', 'trades', 'index'] as const;
const DATA_TERMS = ['entitlement', 'redistribution', 'retention', 'privacy', 'commercial'] as const;

const DEVELOPER_HOSTS_UNSET = 'trade.developer_hosts_unset';
const DEVELOPER_DATA_TERMS_UNSET = 'trade.developer_data_terms_unset';
const DEVELOPER_REGIONAL_RULE_UNSET = 'trade.developer_regional_rule_unset';
const DEVELOPER_BOT_POLICY_UNSET = 'trade.developer_bot_policy_unset';
const DEVELOPER_STREAM_HOSTS_UNSET = 'trade.developer_stream_hosts_unset';
const REGIONAL_RULE_MAX = 1000;
const BOT_POLICY_MAX = 4000;

const HOST = /^(?=.{1,253}(?::\d{1,5})?$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/;
const hostText = z
  .string()
  .regex(HOST)
  .refine((host) => {
    const port = host.split(':')[1];
    return port === undefined || (Number(port) >= 1 && Number(port) <= 65535);
  }, 'port out of range');

const hostsSchema = z
  .partialRecord(z.enum(DEVELOPER_PROTOCOLS), z.partialRecord(z.enum(DEVELOPER_ENVIRONMENTS), hostText))
  .refine((value) => Object.values(value).some((environments) => Object.keys(environments ?? {}).length > 0), 'names no host');
const streamHostsSchema = z
  .partialRecord(z.enum(STREAM_ENDPOINTS), z.partialRecord(z.enum(STREAM_HOST_ROLES), hostText))
  .refine((value) => Object.values(value).some((roles) => Object.keys(roles ?? {}).length > 0), 'names no host');
const termText = z.string().trim().min(1).max(500);
const productTerms = z
  .object({ entitlement: termText, redistribution: termText, retention: termText, privacy: termText, commercial: termText })
  .strict();
const termsSchema = z
  .partialRecord(z.enum(DATA_PRODUCTS), productTerms)
  .refine((value) => Object.keys(value).length > 0, 'names no product');

export type DeveloperHostRow = {
  protocol: (typeof DEVELOPER_PROTOCOLS)[number];
  environment: (typeof DEVELOPER_ENVIRONMENTS)[number];
  host: string | null;
};
export type StreamHostRow = {
  endpoint: (typeof STREAM_ENDPOINTS)[number];
  role: (typeof STREAM_HOST_ROLES)[number];
  host: string | null;
};
export type DataTermsRow = {
  product: (typeof DATA_PRODUCTS)[number];
  terms: Record<(typeof DATA_TERMS)[number], string> | null;
};

function parseJsonSetting<T>(name: string, raw: string, schema: z.ZodType<T>): T | null {
  if (raw.trim() === '') return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    throw new Error(`${name} is not JSON. Leave it blank until the owner publishes it.`, { cause });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new Error(`${name} is malformed: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`);
  return parsed.data;
}

export function parseDeveloperHosts(raw: string): DeveloperHostRow[] | null {
  const hosts = parseJsonSetting('TRADE_DEVELOPER_HOSTS', raw, hostsSchema);
  if (!hosts) return null;
  return DEVELOPER_PROTOCOLS.flatMap((protocol) =>
    DEVELOPER_ENVIRONMENTS.map((environment) => ({ protocol, environment, host: hosts[protocol]?.[environment] ?? null })),
  );
}

export function parseDeveloperStreamHosts(raw: string): StreamHostRow[] | null {
  const hosts = parseJsonSetting('TRADE_DEVELOPER_STREAM_HOSTS', raw, streamHostsSchema);
  if (!hosts) return null;
  return STREAM_ENDPOINTS.flatMap((endpoint) =>
    STREAM_HOST_ROLES.map((role) => ({ endpoint, role, host: hosts[endpoint]?.[role] ?? null })),
  );
}

export function parseDataTerms(raw: string): DataTermsRow[] | null {
  const terms = parseJsonSetting('TRADE_DEVELOPER_DATA_TERMS', raw, termsSchema);
  if (!terms) return null;
  return DATA_PRODUCTS.map((product) => ({ product, terms: terms[product] ?? null }));
}

export function parseRegionalRule(raw: string): string | null {
  const rule = raw.trim();
  if (rule === '') return null;
  if ([...rule].length > REGIONAL_RULE_MAX) {
    throw new Error(`TRADE_DEVELOPER_REGIONAL_RULE is malformed: longer than ${REGIONAL_RULE_MAX} characters`);
  }
  return rule;
}

export function parseBotPolicy(raw: string): string | null {
  const policy = raw.trim();
  if (policy === '') return null;
  if ([...policy].length > BOT_POLICY_MAX) {
    throw new Error(`TRADE_DEVELOPER_BOT_POLICY is malformed: longer than ${BOT_POLICY_MAX} characters`);
  }
  return policy;
}

export interface DeveloperPortalDeps {
  hosts: DeveloperHostRow[] | null;
  dataTerms: DataTermsRow[] | null;
  regionalRule: string | null;
  botPolicy?: string | null;
  streamHosts?: StreamHostRow[] | null;
}

export function registerDeveloperPortalRest(app: FastifyInstance, deps: DeveloperPortalDeps): void {
  app.get(DEVELOPER_HOSTS_PATH, async (_req, reply) => {
    if (!deps.hosts) {
      return reply.code(503).send({ code: DEVELOPER_HOSTS_UNSET, message: 'The API hosts are not published yet.' });
    }
    return reply.code(200).send({ hosts: deps.hosts });
  });
  app.get(DEVELOPER_DATA_TERMS_PATH, async (_req, reply) => {
    if (!deps.dataTerms) {
      return reply.code(503).send({ code: DEVELOPER_DATA_TERMS_UNSET, message: 'The market data terms are not published yet.' });
    }
    return reply.code(200).send({ products: deps.dataTerms });
  });
  app.get(DEVELOPER_REGIONAL_RULE_PATH, async (_req, reply) => {
    if (deps.regionalRule === null) {
      return reply.code(503).send({ code: DEVELOPER_REGIONAL_RULE_UNSET, message: 'The regional host rule is not published yet.' });
    }
    return reply.code(200).send({ rule: deps.regionalRule });
  });
  app.get(DEVELOPER_BOT_POLICY_PATH, async (_req, reply) => {
    const policy = deps.botPolicy ?? null;
    if (policy === null) {
      return reply.code(503).send({ code: DEVELOPER_BOT_POLICY_UNSET, message: 'The bot policy is not published yet.' });
    }
    return reply.code(200).send({ policy });
  });
  app.get(DEVELOPER_STREAM_HOSTS_PATH, async (_req, reply) => {
    const hosts = deps.streamHosts ?? null;
    if (hosts === null) {
      return reply.code(503).send({ code: DEVELOPER_STREAM_HOSTS_UNSET, message: 'The stream endpoint hosts are not published yet.' });
    }
    return reply.code(200).send({ endpoints: hosts });
  });
}
