import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PartKind } from './part.js';

export interface Change {
  readonly file: string;
  readonly from: string;
  readonly by: string;
}
/** One line of a built service is another one. It has to have exactly one place, so that a change that no longer fits is never taken for a good day. */
export function changes(path: string, { file, from, by }: Change): void {
  const text = readFileSync(path, 'utf8');
  const places = text.split(from).length - 1;
  if (places !== 1) throw new Error(`"${from}" fits ${places} places of ${file}`);
  writeFileSync(
    path,
    text.replace(from, () => by),
  );
}
/** The folder that is played: the service as it is built, or a copy without what its own code refuses only because this is a story. */
export function asPlayed({ service, eased = [] }: PartKind, folder: string): string {
  if (eased.length === 0) return folder;
  const copy = mkdtempSync(join(tmpdir(), `money-judge-${service}-`));
  for (const what of ['dist', 'package.json']) cpSync(join(folder, what), join(copy, what), { recursive: true });
  symlinkSync(join(folder, 'node_modules'), join(copy, 'node_modules'));
  for (const change of eased) changes(join(copy, 'dist', change.file), change);
  return copy;
}
