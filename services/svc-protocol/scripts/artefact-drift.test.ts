import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { artefactDrift } from './contract-sources.mjs';

// Catches: a committed contract file that is not what the compiler writes.
it('names a committed contract file that is changed, missing or made by no source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'artefact-drift-'));
  try {
    const text = (bytecode: string) => `${JSON.stringify({ sourceHash: '0x1', bytecode }, null, 2)}\n`;
    const built = new Map([
      ['Same.json', text('0xaa')],
      ['Edited.json', text('0xaa')],
      ['Missing.json', text('0xaa')],
    ]);
    writeFileSync(join(dir, 'Same.json'), text('0xaa'));
    writeFileSync(join(dir, 'Edited.json'), text('0xab'));
    writeFileSync(join(dir, 'Stray.json'), text('0xaa'));
    expect(artefactDrift(built, dir)).toEqual([
      "Edited.json: differs from the compiler's output",
      'Missing.json: not committed',
      'Stray.json: no source compiles to it',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
