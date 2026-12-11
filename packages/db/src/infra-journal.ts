import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';

export type InfraDependency = 'postgres' | 'evm-chain' | 'nats';

export type InfraOutcome = 'ran' | 'skipped' | 'required-failed';

export interface InfraProbe {
  readonly dependency: InfraDependency;
  readonly outcome: InfraOutcome;
  readonly target: string;
  readonly suite: string;
  readonly reason: string;
  readonly cause: InfraCause;
  readonly at: string;
  readonly runId: string;
}

export type InfraCause = 'none' | 'absent' | 'contended' | 'refused-auth' | 'other';

const RUN_ID_ENV = 'INTAFACED_RUN_ID';
const JOURNAL_DIR_ENV = 'INTAFACED_INFRA_JOURNAL';

const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

function workspaceRoot(from = process.cwd()): string {
  let dir = resolve(from);
  for (;;) {
    try {
      statSync(join(dir, 'pnpm-workspace.yaml'));
      return dir;
    } catch {
      const parent = dirname(dir);
      if (parent === dir) return resolve(from);
      dir = parent;
    }
  }
}

export function infraJournalDir(): string {
  const override = process.env[JOURNAL_DIR_ENV];
  if (override && override.trim() !== '') return override;
  return join(workspaceRoot(), '.intafaced-run', 'infra');
}

function currentRunId(): string {
  return process.env[RUN_ID_ENV] ?? 'ad-hoc';
}

export function redactUrl(raw: string): string {
  const scrub = (value: string): string =>
    value
      .replace(/\/\/([^:@/\s]*):[^@/\s]*@/g, '//$1:***@')
      .replace(/([?&])([^=&\s]+)=([^&\s]*)/g, (pair, separator: string, key: string) => {
        try {
          return decodeURIComponent(key).toLowerCase() === 'password' ? `${separator}${key}=***` : pair;
        } catch {
          return pair;
        }
      })
      .replace(/(^|\s)(password\s*=\s*)(?:'(?:\\[\s\S]|[^'\\])*(?:'|$)|(?:\\[\s\S]|[^\s\\])*)/gi, '$1$2***');
  try {
    const url = new URL(raw);
    if (url.password) url.password = '***';
    const search = scrub(url.search);
    if (search !== url.search) url.search = search;
    return scrub(url.toString());
  } catch {
    return scrub(raw);
  }
}

export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err ?? '');
  const extra = err as Error & { code?: unknown; errno?: unknown };
  const parts: string[] = [];
  if (typeof extra.code === 'string' || typeof extra.code === 'number') parts.push(String(extra.code));
  if (err.message) parts.push(err.message);
  if (typeof extra.errno === 'string' && extra.errno !== '') parts.push(extra.errno);
  return [...new Set(parts)].join(' — ');
}

function callerSuite(): string {
  const stack = new Error().stack ?? '';
  const root = workspaceRoot();
  for (const line of stack.split('\n').slice(1)) {
    const match = /\(?((?:file:\/\/\/|[A-Za-z]:|\/)[^()]*?\.(?:test|spec)\.[cm]?[jt]sx?)/.exec(line);
    if (!match?.[1]) continue;
    let file = match[1];
    if (file.startsWith('file:///')) {
      try {
        file = decodeURIComponent(new URL(file).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
      } catch {
      }
    }
    return relative(root, file).replace(/\\/g, '/');
  }
  return '<unknown suite>';
}

export function classifyReason(reason: string): InfraCause {
  const text = reason.toLowerCase();
  if (text === '') return 'none';
  if (text.includes('econnrefused') || text.includes('enotfound') || text.includes('ehostunreach') || text.includes('fetch failed')) {
    return 'absent';
  }
  if (
    text.includes('timeout') ||
    text.includes('timed out') ||
    text.includes('etimedout') ||
    text.includes('too_many_connections') ||
    text.includes('too many clients') ||
    text.includes('53300') ||
    text.includes('connection terminated') ||
    text.includes('econnreset')
  ) {
    return 'contended';
  }
  if (text.includes('password') || text.includes('authentication') || text.includes('role ') || text.includes('28p01')) {
    return 'refused-auth';
  }
  return 'other';
}

export interface RecordInfraProbeInput {
  dependency: InfraDependency;
  outcome: InfraOutcome;
  target: string;
  reason?: string;
  suite?: string;
}

export function recordInfraProbe(input: RecordInfraProbeInput): void {
  try {
    const reason = redactUrl(input.reason ?? '');
    const probe: InfraProbe = {
      dependency: input.dependency,
      outcome: input.outcome,
      target: redactUrl(input.target),
      suite: input.suite ?? callerSuite(),
      reason: reason.slice(0, 400),
      cause: classifyReason(reason),
      at: new Date().toISOString(),
      runId: currentRunId(),
    };
    const dir = infraJournalDir();
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `${Date.now()}-${randomUUID()}.json`), JSON.stringify(probe));
  } catch {
  }
}

export function readInfraProbes(runId = process.env[RUN_ID_ENV]): InfraProbe[] {
  const dir = infraJournalDir();
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: InfraProbe[] = [];
  const now = Date.now();
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const probe = JSON.parse(readFileSync(join(dir, name), 'utf8')) as InfraProbe;
      if (runId && runId.trim() !== '') {
        if (probe.runId !== runId) continue;
      } else if (now - Date.parse(probe.at) > STALE_AFTER_MS) {
        continue;
      }
      out.push(probe);
    } catch {
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export function clearInfraProbes(): void {
  try {
    rmSync(infraJournalDir(), { recursive: true, force: true });
  } catch {
  }
}
