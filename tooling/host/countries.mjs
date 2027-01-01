// From which country somebody comes, for the public door (EDGE_GEO_COUNTRY_HEADER). The list is public domain, made new every day from
// what networks say about themselves and how they are reached (`user-country`, github.com/sapics/ip-location-db), and nobody needs an
// account for it. nginx reads the result as one file. It knows countries, never a region inside one, and a phone that roams or a VPN shows
// the country of its network.
import { createHash } from 'node:crypto';

const FROM = 'https://github.com/sapics/ip-location-db/releases/download';
const FILE = 'user-country-cidr.csv';
/** A file that broke off half way never replaces a whole one. */
const LEAST = 300_000;

/** `1.0.0.0/24,AU` on each line; whatever isn't exactly that is left out, so that no line can be read as a setting. */
export const read = (text) =>
  text.split('\n').flatMap((line) => {
    const [, block, country] = /^([0-9a-f.:]+\/\d{1,3}),([A-Z]{2})\r?$/i.exec(line) ?? [];
    return block ? [[block, country.toUpperCase()]] : [];
  });
/** Unknown stays blank: then no header goes on, and the edge lets nobody in on a guess (`edge.region_untrusted`). `front` is who may say for whom it asks. */
export const nginx = (all, front) =>
  `geo $caller_country {\n  default "";\n  proxy ${front};\n${all.map(([block, country]) => `  ${block} ${country};\n`).join('')}}\n`;

export async function everybody() {
  const load = async (release, name) => {
    const res = await fetch(`${FROM}/${release}/${name}`, { signal: AbortSignal.timeout(90_000) });
    if (!res.ok) throw new Error(`the list of countries answered ${res.status}`);
    return res.text();
  };
  const [text, sum] = await Promise.all([load('latest', FILE), load('checksum', `${FILE}.sha256`)]);
  if (!sum.includes(createHash('sha256').update(text).digest('hex')))
    throw new Error('the list of countries is not the one that was published');
  const all = read(text);
  if (all.length < LEAST) throw new Error(`only ${all.length} blocks came, which can't be all`);
  return all;
}
