export type CommitOutcome = { ok: true } | { ok: false; code: string };
export type RecordUpdate<T> = (latest: T) => T;

export const CONFLICT = 'preferences.version_conflict';

export type WriteReply<T> = { ok: true; version: number; value: T | null } | { ok: false; code: string };

export interface RecordIo<T> {
  read(): Promise<{ version: number; value: T | null } | null>;
  write(next: T, ifVersion: number): Promise<WriteReply<T>>;
}

export interface WriteResult<T> {
  outcome: CommitOutcome;
  record?: { version: number; value: T };
  readFailed?: boolean;
}

export async function rebaseAndWrite<T>(
  start: { version: number; value: T },
  io: RecordIo<T>,
  update: RecordUpdate<T>,
  empty: T,
): Promise<WriteResult<T>> {
  let base = start;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const next = update(base.value);
    const reply = await io.write(next, base.version);
    if (reply.ok) return { outcome: { ok: true }, record: { version: reply.version, value: reply.value ?? empty } };
    if (reply.code !== CONFLICT) return { outcome: { ok: false, code: reply.code } };
    const latest = await io.read();
    if (!latest) return { outcome: { ok: false, code: CONFLICT }, readFailed: true };
    base = { version: latest.version, value: latest.value ?? empty };
  }
  return { outcome: { ok: false, code: CONFLICT }, record: base };
}
