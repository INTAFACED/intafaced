import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findRoom } from '../../app/navigation';

// Every address the public pages write out opens a room of the one route table, never "Page not found"
// (J-home-ia-02 #1 and #8).
const here = import.meta.dirname;
const pages = readdirSync(here).filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file));

describe('the public pages link only to rooms', () => {
  it.each(pages)('%s', (file) => {
    const source = readFileSync(join(here, file), 'utf8');
    const hrefs = [...source.matchAll(/href(?:=|: )["'](\/[^"'?#]*)["'?#]/g)].map((match) => match[1]!);
    const lost = hrefs.filter((href) => findRoom(href.replace(/(.)\/$/, '$1')) === undefined);
    expect(lost).toEqual([]);
  });
});
