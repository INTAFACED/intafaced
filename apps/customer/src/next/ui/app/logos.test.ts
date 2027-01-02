/** Every logo is a real file whose source and licence are written down, and a market without one shows its letters. */
import { readdirSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Coin } from './coin.tsx';
import { FILES, logo } from './logos.ts';
import { LISTED } from './listed.test-util.ts';

type Row = { file: string; source: string; licence: string; kind: string; commit?: string; retrieved?: string; contract?: string };
const at = new URL('../../../../../../packages/ui/assets/coins/', import.meta.url),
  pictures = readdirSync(at).filter((name) => name !== 'manifest.json'),
  { assets } = JSON.parse(readFileSync(new URL('manifest.json', at), 'utf8')) as { assets: Record<string, Row> };

it('points every name at a picture that is there', () => {
  expect(Object.entries(FILES).filter(([, file]) => !pictures.includes(file))).toEqual([]);
});

it('has a row with the same file for every name, and a name for every picture', () => {
  expect(Object.fromEntries(Object.entries(assets).map(([name, row]) => [name, row.file]))).toEqual(FILES);
  expect(pictures.filter((file) => !Object.values(FILES).includes(file))).toEqual([]);
});

it('says where each picture came from, and under which licence', () => {
  const licences = ['MIT', 'CC0-1.0', 'Unlicense', 'public-domain', 'project-published', 'INTAFACED-original'];
  expect(Object.entries(assets).filter(([, row]) => !row.source || !row.kind || !licences.includes(row.licence))).toEqual([]);
  // No licence stands behind these, so the row says which day it was fetched, and for a coin which contract it is.
  const own = Object.entries(assets).filter(([, row]) => row.licence === 'project-published');
  expect(own.filter(([, row]) => !row.source.startsWith('https://') || !row.retrieved || (row.kind === 'crypto' && !row.contract))).toEqual(
    [],
  );
});

it('draws a logo where there is one, and two letters where there is none', () => {
  expect(logo('TAO')).toBe('/coins/tao.svg');
  expect(logo('SKHY', true)).toBe(logo('SKHX', true));
  // Perplexity and a coin are both PERP.
  expect(logo('PERP', true)).toBe('/coins/share-perplexity.svg');
  expect(logo('PERP')).toBe('/coins/perp.svg');
  expect(logo('NOLOGO')).toBeNull();
  const letters = renderToStaticMarkup(createElement(Coin, { symbol: 'NOLOGO' }));
  expect(letters).toContain('>NO<');
  expect(letters).not.toContain('<img');
});

/**
 * Their own marks could not be had from an open source or from a page of theirs that lets a reader in, so they keep their letters. OPENAI keeps them
 * because the brand scan lets no customer file hold that name. THINK's own mark is an empty square, which looks like a picture that didn't come.
 */
const LETTERS = ['xyz:OPENAI', 'xyz:SSI', 'xyz:THINK', 'xyz:TWST'];

it('has a logo for every market the exchange lists, but for the few named here', () => {
  expect(LISTED.length).toBeGreaterThan(300);
  expect(LISTED.filter((id) => logo(id.replace(/^.*:/, ''), id.includes(':')) === null)).toEqual(LETTERS);
});
