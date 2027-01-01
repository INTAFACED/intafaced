/**
 * Builds the page into `dist/page`: the glass, the letters, the presses and the coins come from the app as it is in this checkout, so the two never drift apart.
 * `node page/make.mjs <the app> <its coins' package> [another folder to write to]`, and `pnpm build` does it after the service itself.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { build, transformSync } from 'esbuild';

const here = import.meta.dirname;
const [customer, ui, elsewhere] = process.argv.slice(2);
if (!customer || !ui) throw new Error('It has to be told where the app and packages/ui are: see `build` in package.json');
const app = resolve(customer, 'src/next/ui');
const out = resolve(elsewhere ?? join(here, '../dist/page'));
const read = (file) => readFileSync(file, 'utf8');
/** The two small libraries that viem itself signs with. */
const viem = createRequire(join(here, '../package.json')).resolve('viem');

// Night, worked out by the app's own tone.ts.
const tone = read(join(app, 'glass/tone.ts'));
const maker = tone.slice(tone.indexOf('export const TONES'), tone.indexOf('\n}\n', tone.indexOf('function make(')) + 3);
if (!maker.includes('function make(')) throw new Error('tone.ts has another shape now: the page cannot take its colours from it');
const { code } = transformSync(
  `type Rgb = readonly [number, number, number];\n${maker}\nexport const night = make({ tone: 'night', h: null, strong: 1, light: 1, k: 1, coins: 'quiet' });`,
  {
    loader: 'ts',
  },
);
const { night } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

const coins = Object.fromEntries(
  ['btc', 'eth', 'sol', 'hype', 'link', 'doge'].map((c) => [
    c.toUpperCase(),
    `data:image/svg+xml;base64,${readFileSync(join(ui, `assets/coins/${c}.svg`)).toString('base64')}`,
  ]),
);
const logo = /d="([^"]+)"/.exec(read(join(customer, 'public/brand/mark.svg')))[1];
/** What the page takes from the app as values. */
const tint = { streams: night.streams, ink: night.ink, base: night.base, fill: night.fill, rim: night.rim };
const look = `export const COINS = ${JSON.stringify(coins)}; export const LOGO_PATH = ${JSON.stringify(logo)}; export const TINT = ${JSON.stringify(tint)};`;
const {
  outputFiles: [js],
} = await build({
  stdin: { contents: `import './page.js'; import './glass.ts';`, resolveDir: here },
  bundle: true,
  write: false,
  format: 'esm',
  minify: true,
  target: 'es2022',
  plugins: [
    {
      name: 'from the app and from viem',
      setup(b) {
        // From viem's own folder, and by the way of a browser: Node's own files of them ask for `node:crypto`, which a page doesn't have.
        b.onResolve({ filter: /^@noble\// }, ({ path, kind, pluginData }) =>
          pluginData === 'asked' ? null : b.resolve(path, { kind, resolveDir: dirname(viem), pluginData: 'asked' }),
        );
        b.onResolve({ filter: /^made:look$/ }, ({ path }) => ({ path, namespace: 'made' }));
        b.onLoad({ filter: /.*/, namespace: 'made' }, () => ({ loader: 'js', contents: look }));
        b.onResolve({ filter: /^app:/ }, ({ path }) => ({ path: join(app, path.slice(4)) }));
      },
    },
  ],
});

const glass = read(join(app, 'glass/glass.css')).replace(/@font-face \{[\s\S]*?\n\}/, '');
const shared = glass.indexOf('/* ---- Home */');
if (shared < 0) throw new Error('glass.css has another shape now: where its shared part ends is not known');
/** Its rules hold only below the class that carries them, so without it every press and every choice is plain text. */
const press = read(join(app, 'press.css'));
if (!press.includes('\n.surfaceControls {')) throw new Error('press.css has another shape now: which class carries it is not known');
const css = transformSync(
  [
    `@font-face{font-family:Glass;src:url(/glass.woff2) format('woff2');font-weight:200 900;font-stretch:75% 125%}`,
    `:root{${Object.entries(night.css)
      .map(([name, value]) => `${name}:${value}`)
      .join(';')}}`,
    'body{margin:0}',
    glass.slice(0, shared),
    press,
    read(join(app, 'glass/primary.css')),
    read(join(here, 'desk.css')),
  ].join('\n'),
  { loader: 'css', minify: true },
).code;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'page.js'), js.text);
writeFileSync(join(out, 'page.css'), css);
writeFileSync(join(out, 'glass.woff2'), readFileSync(join(app, 'glass/glass.woff2')));
writeFileSync(
  join(out, 'index.html'),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="dark"><title>Partner link · INTAFACED</title><link rel="stylesheet" href="/page.css"><script type="module" src="/page.js"></script></head><body><canvas class="pool"></canvas><div class="glass surfaceControls" id="app"></div></body></html>\n`,
);
