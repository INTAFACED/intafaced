import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LAUNCH_CUSTODY_LAYER = 'off';
export const FROZEN_CUSTODY_LAYER = 'on';
export const LAUNCH_ORDER = 1;

export const NOT_YET_OFF = new Set([]);

export const CUSTODIAL_PART = /-custodial\.pw\.mjs$/;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const JOURNEYS_JSON = path.join(ROOT, 'docs/roadmap/journeys.json');
const JOURNEY_FILE_ID = /^(?:.*\/)?(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/;

export function journeyIdOf(file) {
  return JOURNEY_FILE_ID.exec(String(file))?.[1] ?? null;
}

export function launchJourneyIds(journeys) {
  if (!Array.isArray(journeys) || journeys.length === 0) throw new Error('journeys.json holds no journey');
  return new Set(journeys.filter((j) => j?.order === LAUNCH_ORDER).map((j) => j.id));
}

export function readLaunchJourneyIds(file = JOURNEYS_JSON) {
  return launchJourneyIds(JSON.parse(fs.readFileSync(file, 'utf8')));
}

/** Every journey on the launch list, whatever its custody switch. */
export const readListedJourneyIds = (file = JOURNEYS_JSON) => new Set(JSON.parse(fs.readFileSync(file, 'utf8')).map((j) => j.id));

export function fileCustody(file, launchIds, notYet = NOT_YET_OFF) {
  const name = String(file)
    .split('/')
    .pop()
    .replace(/\.pw\.mjs$/, '');
  return launchIds.has(journeyIdOf(file)) && !notYet.has(name) && !CUSTODIAL_PART.test(String(file))
    ? LAUNCH_CUSTODY_LAYER
    : FROZEN_CUSTODY_LAYER;
}

export function shardCustody(files, launchIds) {
  const list = files.filter(Boolean);
  if (list.length === 0) throw new Error('a shard with no journey file has no custody switch');
  const by = Map.groupBy(list, (f) => fileCustody(f, launchIds));
  if (by.size > 1)
    throw new Error(
      `one shard mixes custody ${LAUNCH_CUSTODY_LAYER} (${by.get(LAUNCH_CUSTODY_LAYER).join(' ')}) and ${FROZEN_CUSTODY_LAYER} (${by.get(FROZEN_CUSTODY_LAYER).join(' ')}); the shard planner keeps them apart (journey-shards.mjs)`,
    );
  return [...by.keys()][0];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--files');
  if (i < 0) {
    console.error('usage: node tooling/scripts/launch-custody.mjs --files "<journey files>"');
    process.exit(2);
  }
  try {
    process.stdout.write(`${shardCustody(String(argv[i + 1] ?? '').split(/\s+/), readLaunchJourneyIds())}\n`);
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}
