import { mkdir, open, rmdir, truncate } from 'node:fs/promises';
import path from 'node:path';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';

const LABEL = 'TEST';
const RAIL = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ASSET = /^[A-Z0-9][A-Z0-9._-]{0,31}$/;
const DECIMAL = /^(0|[1-9]\d*)(\.\d{1,18})?$/;
const MAX_KEY = 512;

export interface RailMovement {
  readonly key: string;
  readonly direction: 'in' | 'out';
  readonly assetId: string;
  readonly amount: bigint;
}

export class RailRecordError extends Error {
  constructor(
    message: string,
    readonly conflict = false,
  ) {
    super(message);
    this.name = 'RailRecordError';
  }
}

interface RecordLine {
  label: string;
  rail: string;
  key: string;
  direction: string;
  assetId: string;
  amount: string;
  at: string;
}

function check(line: RecordLine, where: string): void {
  const ok =
    line?.label === LABEL &&
    typeof line.rail === 'string' &&
    RAIL.test(line.rail) &&
    typeof line.key === 'string' &&
    line.key.length > 0 &&
    line.key.length <= MAX_KEY &&
    (line.direction === 'in' || line.direction === 'out') &&
    typeof line.assetId === 'string' &&
    ASSET.test(line.assetId) &&
    typeof line.amount === 'string' &&
    DECIMAL.test(line.amount) &&
    positive(line.amount) &&
    typeof line.at === 'string' &&
    !Number.isNaN(Date.parse(line.at));
  if (!ok) throw new RailRecordError(`${where} is not a TEST rail record`);
}

function positive(amount: string): boolean {
  try {
    return parseAmount(amount) > 0n;
  } catch {
    return false;
  }
}

const facts = (r: Pick<RecordLine, 'direction' | 'assetId' | 'amount'>) =>
  `${r.direction} ${r.assetId} ${formatAmount(parseAmount(r.amount))}`;

export function railRecorder(dir: string, rail: string, lockWaitMs = 10_000) {
  const file = path.join(dir, `${rail}.jsonl`);
  return {
    async record(movement: RailMovement): Promise<void> {
      if (movement.amount <= 0n) throw new RailRecordError(`${rail} ${movement.key}: only an amount above zero is a movement`);
      const fields = { rail, key: movement.key, direction: movement.direction, assetId: movement.assetId };
      const amount = formatAmount(movement.amount);
      check({ label: LABEL, ...fields, amount, at: new Date().toISOString() }, `${rail} ${movement.key}`);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await withLock(dir, lockWaitMs, async () => {
        const { lines, complete, size } = await readComplete(file, rail);
        const record: RecordLine = { label: LABEL, ...fields, amount, at: new Date().toISOString() };
        const earlier = lines.find((line) => line.key === record.key);
        if (earlier) {
          if (facts(earlier) !== facts(record)) {
            throw new RailRecordError(`${rail} ${record.key} is already recorded as "${facts(earlier)}", not "${facts(record)}"`, true);
          }
          return;
        }
        if (complete < size) await truncate(file, complete);
        const handle = await open(file, 'a', 0o600);
        try {
          await handle.appendFile(`${JSON.stringify(record)}\n`);
          await handle.sync();
        } finally {
          await handle.close();
        }
      });
    },
    async has(key: string): Promise<boolean> {
      return (await readComplete(file, rail)).lines.some((line) => line.key === key);
    },
  };
}

export type RailRecorder = ReturnType<typeof railRecorder>;

async function readComplete(file: string, rail: string): Promise<{ lines: RecordLine[]; complete: number; size: number }> {
  let bytes: Buffer;
  try {
    const handle = await open(file, 'r');
    try {
      bytes = await handle.readFile();
    } finally {
      await handle.close();
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { lines: [], complete: 0, size: 0 };
    throw err;
  }
  const complete = bytes.lastIndexOf(0x0a) + 1;
  const name = path.basename(file);
  const lines: RecordLine[] = [];
  bytes
    .subarray(0, complete)
    .toString('utf8')
    .split('\n')
    .forEach((text, at) => {
      if (text === '') return;
      let line: RecordLine;
      try {
        line = JSON.parse(text) as RecordLine;
      } catch {
        throw new RailRecordError(`${name}:${at + 1} is not JSON`);
      }
      check(line, `${name}:${at + 1}`);
      if (line.rail !== rail) throw new RailRecordError(`${name}:${at + 1} names rail ${line.rail}`);
      lines.push(line);
    });
  return { lines, complete, size: bytes.length };
}

async function withLock<T>(dir: string, waitMs: number, fn: () => Promise<T>): Promise<T> {
  const lock = path.join(dir, '.lock');
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      if (Date.now() > deadline) throw new RailRecordError(`${lock} is held; if no stack command is writing, remove it`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  try {
    return await fn();
  } finally {
    await rmdir(lock);
  }
}
