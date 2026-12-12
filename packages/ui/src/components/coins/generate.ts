import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ART_ID = '__art';

type Manifest = { assets: Record<string, { file: string | null; gradients?: true }> };

function unclipped(svg: string): string {
  const m = svg.match(
    /^(<svg [^>]*viewBox="0 0 24 24"[^>]*>)\s*<g clip-path="url\(#([^)"']+)\)">([\s\S]*)<\/g>\s*<defs>([\s\S]*?)<clipPath id="\2">\s*<rect width="24" height="24" fill="white"\/>\s*<\/clipPath>\s*<\/defs>\s*<\/svg>$/,
  );
  if (!m) return svg;
  const [, open = '', , body = '', rest = ''] = m;
  const defs = rest.trim();
  return `${open}\n${body.trim()}\n${defs ? `<defs>\n${defs}\n</defs>\n` : ''}</svg>`;
}

function refuseReferences(svg: string, file: string): void {
  if (/\sid\s*=|url\(|href\s*=/i.test(svg)) throw new Error(`${file}: art may hold no id, url() or href once inline`);
}

export function withoutFullClip(svg: string, file: string): string {
  const out = unclipped(svg);
  refuseReferences(out, file);
  return out;
}

export function withOwnGradients(svg: string, file: string): string {
  const open = unclipped(svg);
  const gradients = [...open.matchAll(/<(?:linear|radial)Gradient id="([\w-]+)"/g)].flatMap((g) => g[1] ?? []);
  const out = gradients.reduce(
    (text, id, n) => text.replaceAll(`id="${id}"`, `id="${ART_ID}${n}"`).replaceAll(`url(#${id})`, `url(#${ART_ID}${n})`),
    open,
  );
  refuseReferences(out.replace(new RegExp(`\\sid="${ART_ID}\\d+"|url\\(#${ART_ID}\\d+\\)`, 'g'), ''), file);
  return out;
}

function renderCoinArt(dir: string): string {
  const manifest = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8')) as Manifest;
  const entries = (gradients: boolean) =>
    Object.entries(manifest.assets)
      .filter(([, a]) => a.file && (a.gradients ?? false) === gradients)
      .map(([asset, a]) => {
        const svg = readFileSync(`${dir}/${a.file}`, 'utf8').trim();
        return `  ${asset}: ${JSON.stringify((gradients ? withOwnGradients : withoutFullClip)(svg, a.file!))},`;
      })
      .join('\n');
  return `/**
 * GENERATED from manifest.json and the SVG files next to it. Do not edit.
 * Third-party artwork (MIT, see manifest.json); the marks are their projects' trademarks.
 */
// prettier-ignore
export const coinArt: Readonly<Record<string, string>> = {
${entries(false)}
};
// prettier-ignore
export const gradientArt: Readonly<Record<string, string>> = {
${entries(true)}
};
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, '');
  writeFileSync(`${dir}/coin-art.generated.ts`, renderCoinArt(dir));
  console.log('wrote coin-art.generated.ts');
}
