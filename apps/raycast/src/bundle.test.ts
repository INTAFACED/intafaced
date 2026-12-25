/** What the extension is made of. It only reads, so nothing that could sign, trade, hold a session or open a connection may come along. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const { commands, widgets } = JSON.parse(readFileSync(`${HERE}package.json`, 'utf8')) as Record<'commands' | 'widgets', { name: string }[]>;

/** Only sums and the way a date is written. Of the ledger's package that is its arithmetic, and nothing that posts. */
const PACKAGES = /node_modules\/|packages\/(?!money-math\/|venue-contracts\/|i18n\/|ledger-client\/dist\/money\.js$)/;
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
    expect(wrongWith('', ['../../node_modules/viem/index.js', '../../packages/ledger-client/dist/client.js'])).toHaveLength(2);
  });
});
