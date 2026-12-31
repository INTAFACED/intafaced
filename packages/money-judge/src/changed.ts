import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** One place in a built file, and what stands there instead. */
export interface Change {
  readonly file: string;
  readonly from: string;
  readonly by: string;
}
/** A copy of a built service of its own, that can be changed without touching the real one. Whoever makes it takes it away. */
export function copyOf(service: string, { modules = true } = {}): string {
  const copy = mkdtempSync(join(tmpdir(), 'money-copy-'));
  for (const what of ['dist', 'package.json']) cpSync(join(service, what), join(copy, what), { recursive: true });
  if (modules) symlinkSync(join(service, 'node_modules'), join(copy, 'node_modules'));
  return copy;
}
/** Exactly one place, so that a change that no longer fits is never taken for one that was made. */
export function change(folder: string, name: string, { file, from, by }: Change): void {
  const path = join(folder, 'dist', file);
  const text = readFileSync(path, 'utf8');
  const places = text.split(from).length - 1;
  if (places !== 1) throw new Error(`"${name}" fits ${places} places of ${file}`);
  writeFileSync(
    path,
    text.replace(from, () => by),
  );
}
