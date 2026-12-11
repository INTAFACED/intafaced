import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CONTRACT_PROCEDURES } from '@intafaced/contracts/procedure-registry';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Named = { module?: string; path: string; name: string };
const patternsOf = (records: readonly Named[]) =>
  records.flatMap((record) =>
    record.module === undefined
      ? []
      : [
          {
            name: record.name,
            path: record.path,
            byName: new RegExp(`['"\`]${escape(record.module)}['"\`]\\s*,\\s*['"\`]${escape(record.path)}['"\`]`),
            handSchema: new RegExp(`['"\`]${escape(record.path)}['"\`]\\s*:\\s*z\\.`),
          },
        ],
  );

const QUOTED = /(?<=['"`])[A-Za-z0-9.]+(?=['"`])/g;

function stringNamedCalls(source: string, patterns: ReturnType<typeof patternsOf>): string[] {
  const quoted = new Set(source.match(QUOTED));
  return patterns.flatMap((p) => (quoted.has(p.path) && (p.byName.test(source) || p.handSchema.test(source)) ? [p.name] : []));
}

const PATTERNS = patternsOf(CONTRACT_PROCEDURES);

describe('a recorded call is made only by its record', () => {
  it('finds the hand copies #8841 came from', () => {
    expect(stringNamedCalls(`api.query('bank', 'spaces.list', { limit: 200 }, z.array(s.spaceSchema))`, PATTERNS)).toEqual([
      'bank.spaces.list',
    ]);
    expect(stringNamedCalls(`export const spacesReads = { 'spaces.list': z.array(spaceSchema) }`, PATTERNS)).toEqual(['bank.spaces.list']);
    expect(stringNamedCalls(`api.call(BANK_SPACES_LIST, { limit: 200 })`, PATTERNS)).toEqual([]);
  });

  it('no app source names one by its module and path: use api.call(<RECORD>, input) from its contracts subpath', () => {
    const offenders = files(SRC).flatMap((file) =>
      stringNamedCalls(readFileSync(file, 'utf8'), PATTERNS).map((name) => `${path.relative(SRC, file)}: ${name}`),
    );
    expect(offenders).toEqual([]);
  });
});
