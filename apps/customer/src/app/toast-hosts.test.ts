import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The kit's words about where a ToastProvider is mounted must match the app (#13677): the shells mount the app's one
// host, and a room may nest its own inside it (Pay does). Words saying "once" or "never mount their own" while a room
// nests one tell the next builder the wrong thing.
const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const ui = join(src, '..', '..', '..', 'packages', 'ui', 'src', 'lit');
const SHELLS = new Set(['app/Shell.tsx', 'app/Web3Shell.tsx']);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'harness' || entry.name === 'kit' ? [] : sources(path);
    return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [path] : [];
  });
}

const mounts = sources(src)
  .filter((path) => readFileSync(path, 'utf8').includes('<ToastProvider'))
  .map((path) => relative(src, path).split('\\').join('/'));
const nested = mounts.filter((path) => !SHELLS.has(path));

describe('where a ToastProvider is mounted, and what the kit says about it', () => {
  it('the app shell mounts the one host', () => {
    expect(mounts).toContain('app/Shell.tsx');
  });

  it('a room nests its own provider (Pay), so the words allow one', () => {
    expect(nested).toContain('features/pay/screen/index.tsx');
  });

  it("the kit's contract does not say ToastProvider is mounted once while a room nests its own", () => {
    const contracts = readFileSync(join(ui, 'contracts.ts'), 'utf8');
    const toast = contracts.match(/\n\s*Toast:\s*\n?\s*(['"])(.*?)\1,/s)?.[2];
    expect(toast).toBeDefined();
    expect(toast).not.toMatch(/ToastProvider once/);
    expect(toast).toMatch(/nested/);
  });

  it("the toast component's header and the shell's comment allow a room's own nested provider", () => {
    const header = readFileSync(join(ui, 'components', 'toast.tsx'), 'utf8')
      .split('*/')[0]!
      .replace(/\s*\*\s*/g, ' ');
    expect(header).not.toMatch(/ToastProvider` once/);
    expect(header).toMatch(/nests its own/);
    const shell = readFileSync(join(src, 'app', 'Shell.tsx'), 'utf8');
    expect(shell).not.toMatch(/never mount their own/);
    expect(shell).toMatch(/nests its own/);
  });
});
