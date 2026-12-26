import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { formatAmount, parseAmount } from '../money.js';
import type { KnownApp } from '../domain/result.js';
import type { Sql } from '../store/db.js';
import type { Beside, Reader } from './client.js';
import { unpackLz4 } from './lz4.js';

const DAY = 86_400_000;
/** Files read for one record, the newest days first. Most are under a megabyte. The next record goes on where this one stopped. */
const MAX_FILES = 400;

const list = z.array(z.object({ address: z.string().regex(/^0x[0-9a-f]{40}$/), name: z.string(), source: z.string() }));

/** The names we know, each with the public place it comes from. */
export async function storeKnownApps(db: Sql): Promise<void> {
  const apps = list.parse(JSON.parse(readFileSync(new URL('../../known-apps.json', import.meta.url), 'utf8')));
  await db`INSERT INTO known_apps ${db(apps, 'address', 'name', 'source')}
    ON CONFLICT (address) DO UPDATE SET name = EXCLUDED.name, source = EXCLUDED.source`;
}

export async function knownApps(db: Sql): Promise<Map<string, KnownApp>> {
  const rows = await db`SELECT address, name, source FROM known_apps`;
  return new Map(rows.map((r) => [String(r.address), { address: String(r.address), name: String(r.name), source: String(r.source) }]));
}

const plain = (amount: string): string => formatAmount(parseAmount(amount));

/**
 * Finds out which app a fee went to. The venue names the apps an address has approved, and publishes one file per app and day with
 * every trade made through it. Only a trade that is in such a file gets the app's address. Nothing is guessed.
 *
 * A file that cannot be read leaves the app unidentified; it never stops a record.
 */
export async function identifyApps(
  db: Sql,
  { venue, address, now, warn }: { venue: Reader & Beside; address: string; now: number; warn: (message: string) => void },
): Promise<void> {
  const days = await db`SELECT DISTINCT time_ms / ${DAY}::bigint AS day FROM fills
    WHERE address = ${address} AND app_fee > 0 AND app IS NULL AND time_ms < ${Math.floor(now / DAY) * DAY} ORDER BY day DESC`;
  if (days.length === 0) return;
  const approved = z.array(z.string()).safeParse(await venue.info({ type: 'approvedBuilders', user: address }));
  if (!approved.success) return warn('the list of approved apps was not understood');
  let files = 0;
  const apps = approved.data.map((a) => a.toLowerCase());
  // Day by day, the newest first, so that no app's old days come before another one's new ones.
  for (const row of days)
    for (const app of apps) {
      const day = Number(row.day) * DAY;
      const source = `app:${app}:${day}`;
      const [done] = await db`SELECT 1 FROM read_progress WHERE address = ${address} AND source = ${source}`;
      if (done || files >= MAX_FILES) continue;
      files++;
      try {
        const final = await matchDay(db, { venue, address, app, day, now });
        if (final)
          await db`INSERT INTO read_progress (address, source, read_to_ms) VALUES (${address}, ${source}, ${day + DAY}) ON CONFLICT DO NOTHING`;
      } catch (err) {
        warn(`app file not read: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
}

/** Those of these trades that an app's file has: same second, market, side, price, size and fee, and each of its lines for one of them. */
export function inAppFile<T extends Readonly<Record<string, unknown>>>(text: string, address: string, fills: readonly T[]): T[] {
  const [head = '', ...lines] = text.split('\n');
  const column = new Map(head.split(',').map((name, i) => [name, i]));
  const get = (cells: string[], name: string): string => cells[column.get(name) ?? -1] ?? '';

  const key = (seconds: number, { coin, side, px, sz, fee }: { coin: string; side: string; px: string; sz: string; fee: string }): string =>
    [seconds, coin, side, plain(px), plain(sz), plain(fee)].join(' ');
  /** How often each trade is in the file: two alike must not both match one line. */
  const inFile = new Map<string, number>();
  for (const line of lines) {
    if (!line.toLowerCase().includes(address)) continue;
    const cells = line.split(',');
    if (get(cells, 'user').toLowerCase() !== address) continue;
    const seconds = Math.floor(Date.parse(get(cells, 'time')) / 1000);
    const k = key(seconds, {
      coin: get(cells, 'coin'),
      side: get(cells, 'side') === 'Bid' ? 'B' : 'A',
      px: get(cells, 'px'),
      sz: get(cells, 'sz'),
      fee: get(cells, 'builder_fee'),
    });
    inFile.set(k, (inFile.get(k) ?? 0) + 1);
  }
  return fills.filter((f) => {
    const k = key(Math.floor(Number(f.time_ms) / 1000), {
      coin: String(f.coin),
      side: String(f.side),
      px: String(f.px),
      sz: String(f.sz),
      fee: String(f.app_fee),
    });
    const left = inFile.get(k) ?? 0;
    inFile.set(k, left - 1);
    return left > 0;
  });
}

/** False: the file may still come. */
async function matchDay(
  db: Sql,
  { venue, address, app, day, now }: { venue: Beside; address: string; app: string; day: number; now: number },
): Promise<boolean> {
  const date = new Date(day).toISOString().slice(0, 10).replaceAll('-', '');
  const response = await venue.appFile(`${app}/${date}.csv.lz4`);
  // External: a day without trades has no file, and neither has a day that ended a moment ago. The server says 403 or 404 for both.
  if (response.status === 403 || response.status === 404) return now - day > 4 * DAY;
  if (!response.ok) throw new Error(`answered ${response.status}`);
  const text = unpackLz4(Buffer.from(await response.arrayBuffer())).toString('utf8');
  const fills = await db`SELECT tid, side, time_ms, coin, px::text, sz::text, app_fee::text FROM fills
    WHERE address = ${address} AND app_fee > 0 AND app IS NULL AND time_ms >= ${day} AND time_ms < ${day + DAY} ORDER BY ord`;
  // Two trades can share a number, so the moment and the market belong to it.
  const matched = inAppFile(text, address, fills).map((f) => `${f.tid} ${f.side} ${f.time_ms} ${f.coin}`);
  await db`UPDATE fills SET app = ${app} WHERE address = ${address} AND time_ms >= ${day} AND time_ms < ${day + DAY}
    AND (tid::text || ' ' || side || ' ' || time_ms::text || ' ' || coin) = ANY(${matched})`;
  return true;
}
