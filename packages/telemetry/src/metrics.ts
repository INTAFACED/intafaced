export const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8';

export const REQUESTS_TOTAL = 'intafaced_http_requests_total';

export const REQUEST_DURATION_SECONDS = 'intafaced_http_request_duration_seconds';

export const DURATION_BUCKETS: readonly number[] = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

const KNOWN_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

export interface HttpRequestLabels {
  readonly service: string;
  readonly module: string;
  readonly method: string;
  readonly status: string;
  readonly outcome: string;
}

export const MODULE_LOCAL = '_local';
export const MODULE_UNROUTED = '_unrouted';
export const MODULE_OVERFLOW = '_overflow';

const OVERFLOW_LABELS: HttpRequestLabels = {
  service: MODULE_OVERFLOW,
  module: MODULE_OVERFLOW,
  method: MODULE_OVERFLOW,
  status: MODULE_OVERFLOW,
  outcome: MODULE_OVERFLOW,
};

interface Series {
  readonly labels: HttpRequestLabels;
  count: number;
  sum: number;
  readonly buckets: number[];
}

export function statusClass(status: number): string {
  if (!Number.isFinite(status) || status < 100 || status >= 600) return '5xx';
  if (status >= 500) return '5xx';
  if (status >= 400) return '4xx';
  if (status >= 300) return '3xx';
  if (status >= 200) return '2xx';
  return '2xx';
}

export function methodLabel(method: string | undefined): string {
  const upper = (method ?? '').toUpperCase();
  return KNOWN_METHODS.has(upper) ? upper : '_other';
}

function labelKey(l: HttpRequestLabels): string {
  return [l.service, l.module, l.method, l.status, l.outcome].join('\u0000');
}

function escapeLabelValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function escapeHelp(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
}

function renderLabels(l: HttpRequestLabels, extra?: Record<string, string>): string {
  const pairs = [
    `service="${escapeLabelValue(l.service)}"`,
    `module="${escapeLabelValue(l.module)}"`,
    `method="${escapeLabelValue(l.method)}"`,
    `status="${escapeLabelValue(l.status)}"`,
    `outcome="${escapeLabelValue(l.outcome)}"`,
    ...Object.entries(extra ?? {}).map(([k, v]) => `${k}="${escapeLabelValue(v)}"`),
  ];
  return `{${pairs.join(',')}}`;
}

function sample(value: number): string {
  return String(value);
}

export class Metrics {
  private readonly series = new Map<string, Series>();

  constructor(private readonly maxSeries = 2_000) {}

  observe(labels: HttpRequestLabels, durationSeconds: number): void {
    let key = labelKey(labels);
    let stored = labels;

    if (!this.series.has(key) && this.series.size >= this.maxSeries) {
      stored = OVERFLOW_LABELS;
      key = labelKey(stored);
    }

    let s = this.series.get(key);
    if (!s) {
      s = { labels: stored, count: 0, sum: 0, buckets: Array.from({ length: DURATION_BUCKETS.length }, () => 0) };
      this.series.set(key, s);
    }

    const seconds = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0;

    s.count += 1;
    s.sum += seconds;
    for (let i = 0; i < DURATION_BUCKETS.length; i += 1) {
      if (seconds <= (DURATION_BUCKETS[i] as number)) s.buckets[i] = (s.buckets[i] as number) + 1;
    }
  }

  size(): number {
    return this.series.size;
  }

  /** What was counted here, for whoever adds it up with the figures of the same service's other processes. */
  figures(): readonly Series[] {
    return [...this.series.values()];
  }

  add(figures: readonly Series[]): this {
    for (const { labels, count, sum, buckets } of figures) {
      const known = this.series.get(labelKey(labels));
      this.series.set(labelKey(labels), {
        labels,
        count: count + (known?.count ?? 0),
        sum: sum + (known?.sum ?? 0),
        buckets: buckets.map((one, i) => one + (known?.buckets[i] ?? 0)),
      });
    }
    return this;
  }

  render(): string {
    const lines: string[] = [
      `# HELP ${REQUESTS_TOTAL} ${escapeHelp('Requests answered, by service, module, method, status class and auth outcome.')}`,
      `# TYPE ${REQUESTS_TOTAL} counter`,
    ];

    for (const s of this.series.values()) {
      lines.push(`${REQUESTS_TOTAL}${renderLabels(s.labels)} ${sample(s.count)}`);
    }

    lines.push(
      `# HELP ${REQUEST_DURATION_SECONDS} ${escapeHelp('Request latency in seconds, measured where the promise to the caller was made.')}`,
      `# TYPE ${REQUEST_DURATION_SECONDS} histogram`,
    );

    for (const s of this.series.values()) {
      for (let i = 0; i < DURATION_BUCKETS.length; i += 1) {
        lines.push(
          `${REQUEST_DURATION_SECONDS}_bucket${renderLabels(s.labels, { le: String(DURATION_BUCKETS[i]) })} ${sample(s.buckets[i] as number)}`,
        );
      }
      lines.push(`${REQUEST_DURATION_SECONDS}_bucket${renderLabels(s.labels, { le: '+Inf' })} ${sample(s.count)}`);
      lines.push(`${REQUEST_DURATION_SECONDS}_sum${renderLabels(s.labels)} ${sample(s.sum)}`);
      lines.push(`${REQUEST_DURATION_SECONDS}_count${renderLabels(s.labels)} ${sample(s.count)}`);
    }

    return `${lines.join('\n')}\n`;
  }
}

export const METRIC_FAMILIES: readonly string[] = [
  REQUESTS_TOTAL,
  `${REQUEST_DURATION_SECONDS}_bucket`,
  `${REQUEST_DURATION_SECONDS}_sum`,
  `${REQUEST_DURATION_SECONDS}_count`,
];

export const EMITTED_LABEL_NAMES: readonly string[] = ['service', 'module', 'method', 'status', 'outcome'];
