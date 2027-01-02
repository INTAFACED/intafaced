// From which country somebody comes, for the public door (EDGE_GEO_COUNTRY_HEADER). The list is public domain, made new every day from
// what networks say about themselves and how they are reached (`user-country`, github.com/sapics/ip-location-db), and nobody needs an
// account for it. nginx reads the result as one file. It knows countries, never a region inside one, and a phone that roams or a VPN shows
// the country of its network.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FROM = 'https://github.com/sapics/ip-location-db/releases/download';
const FILE = 'user-country-cidr.csv';
const RECORD = 'https://api.github.com/repos/sapics/ip-location-db/releases/tags/latest';
/** A file that broke off half way never replaces a whole one. */
const LEAST = 300_000;

/** `1.0.0.0/24,AU` on each line; whatever isn't exactly that is left out, so that no line can be read as a setting. */
export const read = (text) =>
  text.split('\n').flatMap((line) => {
    const [, block, country] = /^([0-9a-f.:]+\/\d{1,3}),([A-Z]{2})\r?$/i.exec(line) ?? [];
    return block ? [[block, country.toUpperCase()]] : [];
  });
/** Unknown stays blank: then no header goes on, and the edge lets nobody in on a guess (`edge.region_untrusted`). `front` is who may say for whom it asks. */
/** So many addresses at least belong to each of these, four fifths of what they had on 2 January 2027. Countries hardly ever lose any. */
const USUAL = { BY: 1_500_000, CU: 200_000, IR: 8_600_000, KP: 1_024, RU: 36_000_000, SY: 1_000_000, US: 1_200_000_000 };
/** Somebody else makes the list. One that suddenly knows far fewer addresses of a country that matters here is not used. */
export function usual(all) {
  const has = {};
  for (const [block, country] of all)
    if (!block.includes(':')) has[country] = (has[country] ?? 0) + 2 ** (32 - Number(block.split('/')[1]));
  const few = Object.keys(USUAL).filter((country) => !(has[country] >= USUAL[country]));
  if (few.length > 0) throw new Error(`the list of countries knows too few addresses of ${few.join(', ')}`);
  return all;
}

export const nginx = (all, front) =>
  `geo $caller_country {\n  default "";\n  proxy ${front};\n${all.map(([block, country]) => `  ${block} ${country};\n`).join('')}}\n`;

/** A pair of list and checksum, whoever gives it: what doesn't fit its checksum, or isn't whole, never gets in. */
async function pair(listAt, sumAt) {
  const load = async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(90_000) });
    if (!res.ok) throw new Error(`the list of countries answered ${res.status}`);
    return { text: await res.text(), changed: res.headers.get('last-modified') };
  };
  const [{ text, changed }, { text: sum }] = await Promise.all([load(listAt), typeof sumAt === 'string' ? load(sumAt) : sumAt()]);
  if (!sum.includes(createHash('sha256').update(text).digest('hex')))
    throw new Error('the list of countries is not the one that was published');
  const all = read(text);
  if (all.length < LEAST) throw new Error(`only ${all.length} blocks came, which can't be all`);
  return { all, text, sum, changed };
}
/**
 * The publisher replaces the checksum an hour or more after the list. GitHub writes down the sum of every file the moment it is put into a
 * release, so in between its record is asked. Both say the same of the same file, and the same account stands behind both.
 */
async function recorded() {
  const res = await fetch(RECORD, { signal: AbortSignal.timeout(30_000) });
  const sum = res.ok && (await res.json()).assets?.find((one) => one.name === FILE)?.digest;
  const [, hex] = /^sha256:([0-9a-f]{64})$/.exec(sum || '') ?? [];
  if (!hex) throw new Error('the list of countries is not the one that was published');
  return { text: `${hex}  ${FILE}\n` };
}
const published = async () => {
  const list = `${FROM}/latest/${FILE}`;
  return pair(list, `${FROM}/checksum/${FILE}.sha256`).catch((err) => {
    if (!/not the one that was published/.test(err.message)) throw err;
    return pair(list, recorded);
  });
};

export const everybody = async () => (await published()).all;

/**
 * The publisher replaces its list and its checksum an hour or more apart, and until both are new they don't fit. So
 * .github/workflows/countries-daily.yml keeps each pair that did, as a release of ours named after the day of the list.
 */
const KEPT = 'https://github.com/INTAFACED/intafaced/releases/download';
const KEPT_DAYS = 10;
const dayOf = (time) => new Date(time).toISOString().slice(0, 10);

/** The newest pair we kept, and of which day it is. */
export async function lastKept(now = Date.now()) {
  for (let back = 0; back < KEPT_DAYS; back += 1) {
    const day = dayOf(now - back * 86_400_000);
    const at = `${KEPT}/countries-${day}/${FILE}`;
    const one = await pair(at, `${at}.sha256`).catch((err) => {
      if (err.name === 'TimeoutError') throw err;
      return null;
    });
    if (one) return { all: one.all, day };
  }
  throw new Error(`none of the last ${KEPT_DAYS} days was kept either`);
}

/** Writes today's pair into `folder` for the release, and answers with its day. */
export async function keep(folder) {
  const { text, sum, changed } = await published();
  if (!changed) throw new Error('the publisher did not say of which day the list is');
  writeFileSync(join(folder, FILE), text);
  writeFileSync(join(folder, `${FILE}.sha256`), sum);
  return dayOf(changed);
}

// node tooling/host/countries.mjs keep <folder>
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === 'keep') console.log(await keep(process.argv[3]));
