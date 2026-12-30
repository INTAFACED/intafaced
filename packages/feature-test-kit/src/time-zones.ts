import { spawn } from 'node:child_process';
import postgres from 'postgres';
import { startPostgres } from './postgres.js';

/** At noon in UTC it is the day after in the first one, and at five in the morning still the day before in the second one. */
const ZONES = [
  { zone: 'Pacific/Kiritimati', minutesAhead: 14 * 60 },
  { zone: 'Pacific/Pago_Pago', minutesAhead: -11 * 60 },
] as const;

/**
 * For a service that keeps days: does it with this process and its database ahead of UTC, and once more behind it. A day that shifts by one
 * throws no error, so nothing else would show it. Each time there is a new database, made by the service's own `scripts/migrate.ts`; the test
 * runs in the service's folder, as vitest does. `url` belongs to its owner.
 */
export async function aheadAndBehindUtc(feature: string, run: (url: string, zone: string) => Promise<void>): Promise<void> {
  const server = await startPostgres(feature);
  const before = process.env.TZ;
  try {
    for (const { zone, minutesAhead } of ZONES) {
      const name = `days_${zone.replaceAll(/[^a-z]/gi, '_').toLowerCase()}`;
      const url = await server.database(name);
      const owner = postgres(url, { infer: true, max: 1, onnotice: () => undefined });
      await owner.unsafe(`ALTER DATABASE ${name} SET TimeZone TO '${zone}'`);
      await owner.end();
      await migrate(url);
      process.env.TZ = zone;
      if (new Date().getTimezoneOffset() !== -minutesAhead) throw new Error(`this process did not move to ${zone}`);
      const there = postgres(url, { infer: true, max: 1 });
      const [said] = await there<{ zone: string }[]>`SELECT current_setting('TimeZone') AS zone`;
      await there.end();
      if (said?.zone !== zone) throw new Error(`the database did not move to ${zone}`);
      await run(url, zone);
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
    await server.stop();
  }
}

function migrate(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, DATABASE_URL: url };
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let said = '';
    for (const from of [child.stdout, child.stderr]) from.on('data', (more: Buffer) => (said += more.toString()));
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`the migration failed: ${said}`))));
  });
}
