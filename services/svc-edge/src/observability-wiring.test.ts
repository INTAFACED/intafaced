import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EMITTED_LABEL_NAMES, metricNamesIn } from '@intafaced/telemetry';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { METRICS_PATH, markAuthOutcome, registerMetrics } from './metrics.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');

const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

function blockAt(text: string, indent: number, key: string): string {
  const pad = ' '.repeat(indent);
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l === `${pad}${key}:` || l.startsWith(`${pad}${key}: `));
  if (start < 0) throw new Error(`no block "${key}" at indent ${indent}`);

  const out = [lines[start] as string];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] as string;
    if (line.trim() !== '' && !line.startsWith(`${pad} `) && !line.startsWith(`${pad}\t`)) break;
    out.push(line);
  }
  return out.join('\n');
}

function scrapeJob(prometheusYaml: string, jobName: string): string {
  const lines = prometheusYaml.split(/\r?\n/);
  const starts = lines.reduce<number[]>((acc, l, i) => (l.trim() === `- job_name: ${jobName}` ? [...acc, i] : acc), []);

  expect(starts).toHaveLength(1);
  const start = starts[0] as number;

  const out = [lines[start] as string];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] as string;
    if (/^\s*- /.test(line) && !/^\s{6,}- /.test(line)) break;
    if (line.trim() !== '' && !/^\s{4}/.test(line)) break;
    out.push(line);
  }
  return out.join('\n');
}

async function liveScrape(): Promise<string> {
  const app = Fastify({ logger: false });
  registerMetrics(app, { service: 'svc-edge' });
  app.all('/api/trade/*', async (req) => {
    markAuthOutcome(req, 'authenticated');
    return { ok: true };
  });
  await app.ready();

  await app.inject({ method: 'POST', url: '/api/trade/orders', payload: {} });
  await app.inject({ method: 'GET', url: '/api/nope' });

  const res = await app.inject({ method: 'GET', url: METRICS_PATH });
  await app.close();
  expect(res.statusCode).toBe(200);
  return res.body;
}

const PROMQL_IDENTIFIERS = new Set([
  'sum',
  'rate',
  'irate',
  'increase',
  'avg',
  'min',
  'max',
  'count',
  'count_values',
  'stddev',
  'stdvar',
  'topk',
  'bottomk',
  'quantile',
  'histogram_quantile',
  'clamp',
  'clamp_min',
  'clamp_max',
  'round',
  'abs',
  'ceil',
  'floor',
  'exp',
  'ln',
  'log2',
  'log10',
  'sqrt',
  'delta',
  'idelta',
  'deriv',
  'predict_linear',
  'absent',
  'absent_over_time',
  'changes',
  'resets',
  'label_replace',
  'label_join',
  'time',
  'timestamp',
  'vector',
  'scalar',
  'sort',
  'sort_desc',
  'group',
  'last_over_time',
  'avg_over_time',
  'sum_over_time',
  'min_over_time',
  'max_over_time',
  'count_over_time',
  'quantile_over_time',
  'stddev_over_time',
  'by',
  'without',
  'on',
  'ignoring',
  'group_left',
  'group_right',
  'offset',
  'bool',
  'and',
  'or',
  'unless',
]);

function metricsIn(expr: string): ReadonlySet<string> {
  const stripped = expr
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\b(?:by|without|on|ignoring|group_left|group_right)\s*\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/"[^"]*"/g, ' ');

  const found = new Set<string>();
  for (const m of stripped.matchAll(/[a-zA-Z_:][a-zA-Z0-9_:]*/g)) {
    const id = m[0];
    if (!PROMQL_IDENTIFIERS.has(id)) found.add(id);
  }
  return found;
}

interface Panel {
  readonly id?: number;
  readonly title?: string;
  readonly type?: string;
  readonly datasource?: { readonly uid?: string };
  readonly targets?: readonly { readonly expr?: string; readonly datasource?: { readonly uid?: string } }[];
}

interface Dashboard {
  readonly uid?: string;
  readonly title?: string;
  readonly panels?: readonly Panel[];
  readonly templating?: { readonly list?: readonly { readonly query?: unknown; readonly definition?: string }[] };
}

const DASHBOARD_REL = 'tooling/infra/grafana/dashboards/edge-slo.json';
const dashboard = (): Dashboard => JSON.parse(read(DASHBOARD_REL)) as Dashboard;

describe('the scrape config reaches the endpoint this service actually serves', () => {
  const job = () => scrapeJob(read('tooling/infra/prometheus.yaml'), 'svc-edge');

  it('targets the compose service name, not localhost and not a host port', () => {
    const targets = /targets:\s*\[([^\]]*)\]/.exec(job());
    expect(targets).not.toBeNull();

    const hosts = (targets?.[1] ?? '').split(',').map((t) => t.trim().replace(/^['"]|['"]$/g, ''));
    expect(hosts).toEqual(['svc-edge:4000']);

    expect(hosts.join()).not.toContain('localhost');
    expect(hosts.join()).not.toContain('127.0.0.1');
  });

  it('names the port svc-edge is actually configured to listen on', () => {
    const composeEdge = blockAt(read('docker-compose.apps.yml'), 2, 'svc-edge');
    const httpPort = /HTTP_PORT:\s*'?(\d+)'?/.exec(composeEdge)?.[1];

    expect(httpPort).toBeDefined();

    const target = /targets:\s*\[\s*['"]([^'"]+)['"]/.exec(job())?.[1];
    const [host, port] = (target ?? '').split(':');

    expect(port).toBe(httpPort);
    expect(host).toBe('svc-edge');
    expect(read('docker-compose.apps.yml')).toContain(`\n  ${host}:\n`);
  });

  it('scrapes the path the service registers, character for character', () => {
    const metricsPath = /metrics_path:\s*(\S+)/.exec(job())?.[1];
    expect(metricsPath).toBe(METRICS_PATH);
  });

  it('sits on the same compose network as prometheus', () => {
    expect(read('docker-compose.apps.yml')).toMatch(/include:\s*\n\s*-\s*docker-compose\.yml/);
    expect(read('docker-compose.yml')).toContain('prom/prometheus');
  });

  it('adds no label the exposition already owns', () => {
    const block = job();
    for (const name of EMITTED_LABEL_NAMES) {
      expect(block).not.toMatch(new RegExp(`^\\s+${name}:`, 'm'));
    }
  });

  it('scrapes well inside the rate limiter per-client budget', () => {
    const interval = /scrape_interval:\s*(\d+)s/.exec(job())?.[1];
    expect(interval).toBeDefined();

    const perMinute = 60 / Number(interval);

    const envSrc = read('services/svc-edge/src/env.ts');
    expect(envSrc).not.toMatch(/EDGE_RATE_LIMIT_MAX:\s*z\.coerce\.number\(\)\.int\(\)\.min\(1\)\.default\(300\)/);
    expect(envSrc).not.toMatch(/EDGE_RATE_LIMIT_WINDOW_MS:[^\n]*?\.default\(/);

    const ownerExampleMax = 300;
    const ownerExampleWindowMs = 60_000;
    const budgetPerMinute = ownerExampleMax * (60_000 / ownerExampleWindowMs);
    expect(perMinute).toBeLessThan(budgetPerMinute / 10);
  });
});

describe('the dashboard is loadable, and queries series that exist', () => {
  it('every panel points at a datasource the provisioning actually defines', () => {
    const datasources = read('tooling/infra/grafana/provisioning/datasources/datasources.yaml');
    const declared = new Set([...datasources.matchAll(/^\s*uid:\s*(\S+)/gm)].map((m) => m[1] as string));

    expect(declared.has('intafaced-prom')).toBe(true);

    for (const panel of dashboard().panels ?? []) {
      expect(declared).toContain(panel.datasource?.uid);
      for (const target of panel.targets ?? []) {
        expect(declared).toContain(target.datasource?.uid);
      }
    }
  });

  it('names only metrics present in a live scrape of the real endpoint', async () => {
    const emitted = metricNamesIn(await liveScrape());
    expect(emitted.size).toBeGreaterThan(0);

    const referenced = new Set<string>();
    for (const panel of dashboard().panels ?? []) {
      for (const target of panel.targets ?? []) {
        if (!target.expr) continue;
        for (const metric of metricsIn(target.expr)) referenced.add(metric);
      }
    }

    expect(referenced.size).toBeGreaterThan(0);
    for (const metric of referenced) {
      expect([...emitted]).toContain(metric);
    }
  });

  it('its template variable reads a label from a metric that exists', async () => {
    const emitted = metricNamesIn(await liveScrape());
    const definitions = (dashboard().templating?.list ?? []).map((v) => v.definition ?? '');

    for (const def of definitions) {
      const inner = /label_values\(\s*([a-zA-Z_:][a-zA-Z0-9_:]*)\s*,\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\)/.exec(def);
      expect(inner).not.toBeNull();
      expect([...emitted]).toContain(inner?.[1]);
      expect([...EMITTED_LABEL_NAMES]).toContain(inner?.[2]);
    }
  });
});

describe('Grafana can find the dashboard at all', () => {
  const PROVIDER_REL = 'tooling/infra/grafana/provisioning/dashboards/dashboards.yaml';

  it('the provider path is mounted, and it is mounted from the directory the JSON lives in', () => {
    const containerPath = /path:\s*(\S+)/.exec(read(PROVIDER_REL))?.[1];
    expect(containerPath).toBeTruthy();

    const grafana = blockAt(read('docker-compose.yml'), 2, 'grafana');
    const mount = [...grafana.matchAll(/-\s*\.\/(\S+?):(\S+?)(?::ro)?$/gm)].find((m) => m[2] === containerPath);

    expect(mount, `no compose mount onto ${containerPath}`).toBeDefined();

    expect(DASHBOARD_REL.startsWith(`${mount?.[1]}/`)).toBe(true);
  });

  it('the datasource provisioning is mounted too', () => {
    const grafana = blockAt(read('docker-compose.yml'), 2, 'grafana');
    expect(grafana).toContain('./tooling/infra/grafana/provisioning:/etc/grafana/provisioning');
  });
});
