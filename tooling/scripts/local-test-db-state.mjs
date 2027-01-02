import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PG_THROWAWAY_FLAGS = '-c fsync=off -c synchronous_commit=off -c full_page_writes=off';

const PG_EPHEMERAL_TUNING =
  '-c shared_buffers=8MB -c max_connections=40 -c max_locks_per_transaction=512 -c work_mem=1MB -c maintenance_work_mem=8MB -c wal_buffers=512kB -c max_worker_processes=2 -c max_parallel_workers=0 -c max_logical_replication_workers=0 -c jit=off -c autovacuum=off';

const PG_DURABLE_MIN_RAM_BYTES = 4 * 1024 * 1024 * 1024;
const PG_MEM_SIZE_RE = /^[1-9]\d{0,3}(?:kB|MB)$/;
const PG_DURABLE_TAIL =
  '-c max_connections=60 -c max_locks_per_transaction=512 -c maintenance_work_mem=16MB -c wal_buffers=2MB -c max_worker_processes=3 -c max_parallel_workers=0 -c max_logical_replication_workers=0 -c autovacuum_max_workers=1';

function pgMemSetting(raw, fallback) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return PG_MEM_SIZE_RE.test(value) ? value : fallback;
}

export const pgDurable = (env = process.env) => env.LOCAL_STACK_PG_DURABLE === '1';

export const pgServerFlags = (env = process.env) => (pgDurable(env) ? '' : PG_THROWAWAY_FLAGS);

export const pgTuningFlags = (env = process.env, { totalMemBytes = os.totalmem() } = {}) => {
  // The rooms beside the app stand on the same database, with a few connections each.
  const forRooms = (flags) =>
    ['on', 'all'].includes(env.LOCAL_STACK_ROOMS) ? flags.replace(/max_connections=\d+/, 'max_connections=110') : flags;
  if (!pgDurable(env)) return forRooms(PG_EPHEMERAL_TUNING);
  const roomy = Number.isFinite(totalMemBytes) && totalMemBytes >= PG_DURABLE_MIN_RAM_BYTES;
  const sharedBuffers = pgMemSetting(env.LOCAL_STACK_PG_SHARED_BUFFERS, roomy ? '128MB' : '32MB');
  const workMem = pgMemSetting(env.LOCAL_STACK_PG_WORK_MEM, roomy ? '8MB' : '4MB');
  return `-c shared_buffers=${sharedBuffers} -c work_mem=${workMem} ${forRooms(PG_DURABLE_TAIL)}`;
};

const ACCOUNT_FILES = [
  {
    file: 'founders.json',
    ids: (json) => (Array.isArray(json?.founders) ? json.founders.map((f) => f?.userId) : []),
    companions: ['founder-totp-steps.json', path.join('run', 'identity-founder-pin.json')],
  },
  {
    file: 'operators.json',
    ids: (json) => Object.values(json?.operators ?? {}).map((o) => o?.userId),
    companions: [],
  },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function namedAccountIds(stateDir, entry, { read = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  let json;
  try {
    json = JSON.parse(read(path.join(stateDir, entry.file)));
  } catch {
    return [];
  }
  return entry.ids(json).filter((id) => typeof id === 'string' && UUID_RE.test(id));
}

export function hasNamedAccountFiles(stateDir, { read } = {}) {
  return ACCOUNT_FILES.some((entry) => namedAccountIds(stateDir, entry, { read }).length > 0);
}

export function lostAccountFiles(stateDir, present, { read } = {}) {
  const lost = [];
  for (const entry of ACCOUNT_FILES) {
    const ids = namedAccountIds(stateDir, entry, { read });
    if (ids.length === 0) continue;
    const gone = ids.filter((id) => !present.has(id.toLowerCase()));
    if (gone.length === 0) continue;
    if (gone.length < ids.length)
      throw new Error(
        `${entry.file} names ${ids.length} accounts and identity holds only ${ids.length - gone.length} of them; ` +
          `move it aside by hand once the database is the one you want`,
      );
    lost.push(entry);
  }
  return lost;
}

export function retireAccountFiles(stateDir, entries, { now = new Date(), rename = fs.renameSync, exists = fs.existsSync } = {}) {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const moved = [];
  for (const entry of entries) {
    for (const rel of [entry.file, ...entry.companions]) {
      const from = path.join(stateDir, rel);
      if (!exists(from)) continue;
      const to = `${from}.lost-${stamp}`;
      rename(from, to);
      moved.push(to);
    }
  }
  return moved;
}
