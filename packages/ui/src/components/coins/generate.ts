import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ART_ID = '__art';

type Manifest = { assets: Record<string, { file: string | null }> };

export function withoutFullClip(svg: string, file: string): string {
  const m = svg.match(
    /^(<svg [^>]*viewBox="0 0 24 24"[^>]*>)\s*<g clip-path="url\(#([^)"']+)\)">([\s\S]*)<\/g>\s*<defs>([\s\S]*?)<clipPath id="\2">\s*<rect width="24" height="24" fill="white"\/>\s*<\/clipPath>\s*<\/defs>\s*<\/svg>$/,
  );
  const [, open = '', , body = '', rest = ''] = m ?? [];
  const defs = rest.trim();
  const unclipped = m ? `${open}\n${body.trim()}\n${defs ? `<defs>\n${defs}\n</defs>\n` : ''}</svg>` : svg;
  const gradients = [...unclipped.matchAll(/<(?:linear|radial)Gradient id="([\w-]+)"/g)].flatMap((g) => g[1] ?? []);
  const out = gradients.reduce(
    (text, id, n) => text.replaceAll(`id="${id}"`, `id="${ART_ID}${n}"`).replaceAll(`url(#${id})`, `url(#${ART_ID}${n})`),
    unclipped,
  );
  const foreign = out.replace(new RegExp(`\\sid="${ART_ID}\\d+"|url\\(#${ART_ID}\\d+\\)`, 'g'), '');
  if (/\sid\s*=|url\(|href\s*=/i.test(foreign)) throw new Error(`${file}: art may hold no id but a gradient's, no url() and no href`);
  return out;
}

function renderCoinArt(dir: string): string {
  const manifest = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8')) as Manifest;
  const entries = Object.entries(manifest.assets)
    .filter(([, a]) => a.file)
    .map(([asset, a]) => `  ${asset}: ${JSON.stringify(withoutFullClip(readFileSync(`${dir}/${a.file}`, 'utf8').trim(), a.file!))},`);
  return `/**
 * GENERATED from manifest.json and the SVG files next to it. Do not edit.
 * Third-party artwork (MIT, see manifest.json); the marks are their projects' trademarks.
 */
// prettier-ignore
export const coinArt: Readonly<Record<string, string>> = {
${entries.join('\n')}
};
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, '');
  writeFileSync(`${dir}/coin-art.generated.ts`, renderCoinArt(dir));
  console.log('wrote coin-art.generated.ts');
}
