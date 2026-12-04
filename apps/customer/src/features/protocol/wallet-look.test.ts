import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Paths from the package root, where vitest runs.
const PROTOCOL = 'src/features/protocol';

const sweepRoutes = (): string[] =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import { sweepRoutes } from '../../tooling/ci/look-gate/rooms.mjs'; console.log(JSON.stringify(sweepRoutes()))",
      ],
      { encoding: 'utf8' },
    ),
  );

/** Every stylesheet of the protocol rooms, the wallet's among them. */
const sheets = (dir = PROTOCOL): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sheets(join(dir, e.name)) : e.name.endsWith('.css') ? [join(dir, e.name)] : [],
  );

/**
 * The names the desk's kit replaced (#13339): `--color-*`, `--font-sans`, `--text-*`, `--spacing-*`, and the `--if-*`
 * names for colour, text size, line height, font and radius. The `--if-space-*` steps and motion names stay.
 */
const OLD_NAME =
  /--(?:color-[\w-]+|font-sans|text-\d+|spacing-[\w-]+|if-(?:text|leading|weight|font|r|lime|line|fg|bg|panel|field|hover|raised|accent|warn|error|up|down|scrim|focus|grid|overlay|on|pill|popover|menu|tooltip)[\w-]*)\b/;

describe('the wallet pages on the desk kit (#13339)', () => {
  it('puts /wallet, /wallet/embedded, /wallet/send and /wallet/venue in the look gate', () => {
    expect(sweepRoutes()).toEqual(expect.arrayContaining(['/wallet', '/wallet/embedded', '/wallet/send', '/wallet/venue']));
  });

  it('leaves no old token name in the protocol rooms’ stylesheets', () => {
    const files = sheets();
    expect(files).toContain(`${PROTOCOL}/protocol.css`);
    const found = files.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) => (OLD_NAME.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : [])),
    );
    expect(found).toEqual([]);
  });

  it('leaves no raw pixel size in the protocol rooms’ stylesheets outside media queries and hairlines', () => {
    const found = sheets().flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          !line.trim().startsWith('@media') && /(?<![\w.])(?!0px\b|1px\b)\d*\.?\d+px\b/.test(line.replace(/\/\*.*?\*\//g, ''))
            ? [`${file}:${i + 1}: ${line.trim()}`]
            : [],
        ),
    );
    expect(found).toEqual([]);
  });
});
