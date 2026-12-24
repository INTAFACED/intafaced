const PLUMBING = /\/venue\/(http-user-venue|venue-read-callers)\.[jt]s:/;
const OWN_CODE = /\/svc-trade\/(?:dist|src)\/(.+?\.[jt]s):(\d+):\d+/;

function readCaller(stack: string | undefined): string {
  for (const line of (stack ?? '').split('\n').slice(1)) {
    if (PLUMBING.test(line)) continue;
    const m = OWN_CODE.exec(line);
    if (m) return `${m[1]}:${m[2]}`;
  }
  return 'unknown';
}

export interface VenueReadsMinute {
  readonly minute: string;
  readonly reads: number;
  readonly byCaller: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

export class VenueReadCallers {
  private current: { startMs: number; byCaller: Map<string, Map<string, number>> } | null = null;
  private readonly captureStacks: boolean;

  constructor(
    private readonly now: () => Date,
    private readonly emit: (minute: VenueReadsMinute) => void,
    options: { readonly captureStacks?: boolean } = {},
  ) {
    this.captureStacks = options.captureStacks ?? false;
  }

  readonly onRead = (path: string): void => this.count(path);

  count(read: string, stack?: string): void {
    const startMs = Math.floor(this.now().getTime() / 60_000) * 60_000;
    if (this.current === null || this.current.startMs !== startMs) {
      if (this.current !== null) this.emit(summary(this.current));
      this.current = { startMs, byCaller: new Map() };
    }
    const resolvedStack = stack !== undefined ? stack : this.captureStacks ? callStack() : undefined;
    const caller = resolvedStack !== undefined ? readCaller(resolvedStack) : 'all';
    const row = this.current.byCaller.get(caller) ?? new Map<string, number>();
    row.set(read, (row.get(read) ?? 0) + 1);
    this.current.byCaller.set(caller, row);
  }
}

function summary(m: { startMs: number; byCaller: Map<string, Map<string, number>> }): VenueReadsMinute {
  const total = (row: Map<string, number>) => [...row.values()].reduce((a, b) => a + b, 0);
  const byCaller: Record<string, Record<string, number>> = {};
  let reads = 0;
  for (const [caller, row] of [...m.byCaller].sort(([, a], [, b]) => total(b) - total(a))) {
    byCaller[caller] = Object.fromEntries([...row].sort(([, a], [, b]) => b - a));
    reads += total(row);
  }
  return { minute: new Date(m.startMs).toISOString(), reads, byCaller };
}

function callStack(): string | undefined {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 30;
  try {
    return new Error().stack;
  } finally {
    Error.stackTraceLimit = limit;
  }
}
