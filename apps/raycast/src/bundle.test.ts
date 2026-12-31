/** What the extension is made of. It only reads, so nothing that could sign, trade or hold a session may come along, and one file alone may connect. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build, type Plugin } from 'esbuild';
import { describe, expect, it } from 'vitest';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const { commands, widgets } = JSON.parse(readFileSync(`${HERE}package.json`, 'utf8')) as Record<'commands' | 'widgets', { name: string }[]>;

/** Only sums and the way a date is written. Of the ledger's package that is its arithmetic, and nothing that posts; of `spendable` the judge of the night. */
const PACKAGES =
  /node_modules\/|packages\/(?!money-math\/|spendable\/dist\/night\/|venue-contracts\/|i18n\/|ledger-client\/dist\/money\.js$|account-reader\/dist\/|venue-hyperliquid\/dist\/wire-json\.js$)/;
/** The one file that connects. What it says and to whom is held by `tooling/ci/boundary-scan.mjs`, so the rest is looked at without it. */
const DOOR = /packages\/account-reader\/dist\/door\.js$/;
const NEVER: readonly [string, RegExp][] = [
  ['signs', /secp256k1|keccak|signTypedData|signMessage|personal_sign|eth_send|approveAgent|privateKey|mnemonic/i],
  ['has a session', /document\.cookie|sessionStorage|localStorage\b|Authorization|Bearer /],
  ['connects', /\bfetch\s*\(|\bWebSocket\b|XMLHttpRequest|EventSource|node:(?:https?|net|tls|dgram)\b/],
  ['starts a program', /child_process|\beval\(|new Function\(/],
];
/** What is wrong with one built file and the files it was made of. */
function wrongWith(text: string, inputs: readonly string[]): string[] {
  return [
    ...inputs.filter((file) => PACKAGES.test(file)).map((file) => `takes ${file}`),
    ...NEVER.filter(([, words]) => words.test(text)).map(([what, words]) => `${what}: ${words.exec(text)![0]}`),
  ];
}
const withoutDoor: Plugin = {
  name: 'without the door',
  setup({ onResolve }) {
    onResolve({ filter: /^\.\/door\.js$/ }, ({ path, resolveDir }) => {
      const file = resolve(resolveDir, path);
      return DOOR.test(file) ? { path: file, external: true } : undefined;
    });
  },
};
async function built(entry: { contents: string } | { file: string }) {
  const { outputFiles, metafile } = await build({
    ...('file' in entry ? { entryPoints: [entry.file] } : { stdin: { contents: entry.contents, resolveDir: `${HERE}src`, loader: 'ts' } }),
    absWorkingDir: HERE,
    bundle: true,
    write: false,
    metafile: true,
    platform: 'node',
    format: 'esm',
    legalComments: 'none',
    jsx: 'automatic',
    external: ['@raycast/api', 'react', 'react/*'],
    logLevel: 'silent',
    plugins: [withoutDoor],
  });
  const [out] = Object.values(metafile.outputs);
  const inputs = Object.entries(out!.inputs)
    .filter(([, { bytesInOutput }]) => bytesInOutput > 0)
    .map(([file]) => file);
  return wrongWith(outputFiles[0]!.text, inputs);
}

describe('the extension', () => {
  for (const file of [...commands.map(({ name }) => `src/${name}.tsx`), ...widgets.map(({ name }) => `src/widgets/${name}.tsx`)])
    it(`${file} only reads`, async () => expect(await built({ file })).toEqual([]));

  // A check that never refuses anything holds nothing.
  it.each([
    ['an order', `export const x = () => fetch('https://a.b');`, 'connects: fetch('],
    ['a signature', `export const x = 'eth_sendTransaction';`, 'signs: eth_send'],
    ['a session', `export const x = () => sessionStorage.getItem('a');`, 'has a session: sessionStorage'],
  ])('finds %s that was planted', async (_name, contents, words) => {
    expect(await built({ contents })).toContain(words);
  });
  it('finds a package that was planted', () => {
    const planted = ['node_modules/viem/index.js', 'packages/ledger-client/dist/client.js', 'packages/spendable/dist/leave.js'];
    expect(
      wrongWith(
        '',
        planted.map((file) => `../../${file}`),
      ),
    ).toHaveLength(3);
  });
});
