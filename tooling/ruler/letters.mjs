// RULER (branch only, never merged). What one character costs that our own letters don't hold: each case in a browser of its own, since a browser searches only once.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
const letters = (file) => `data:font/woff2;base64,${readFileSync(file).toString('base64')}`;
const NEXT = 'apps/customer/src/next/';
const GLASS = 'Glass, sans-serif',
  SYSTEM = 'Glass, system-ui, sans-serif',
  DESK = '"Instrument Sans", system-ui, sans-serif';
// each: name, today's fonts, the new ones, the text, its weight; the two pictures have to be the same
const CASES = [
  ...[...'⇄±←→↗↘≈≤≥▲▼⚠✓⇧⌥'].map((sign) => [`desk ${sign}`, DESK, DESK, sign, 460]),
  ...[...'⇄←→↗≈✓'].map((sign) => [`glass ${sign}`, SYSTEM, SYSTEM, sign, 460]),
  ['swap at 440', DESK, DESK, '⇄', 440],
  ['swap at 500', DESK, DESK, '⇄', 500],
  ['swap at 560', DESK, DESK, '⇄', 560],
  ['swap at 600', DESK, DESK, '⇄', 600],
  ['swap at 700', DESK, DESK, '⇄', 700],
];
const css = `@font-face{font-family:Glass;src:url(${letters(NEXT + 'ui/glass/glass.woff2')});font-weight:200 900;font-stretch:75% 125%}
@font-face{font-family:Columns;src:url(${letters(NEXT + 'ui/columns/geist.woff2')});font-weight:100 900}
@font-face{font-family:Inter;src:url(${letters(NEXT + 'base/fonts/inter.woff2')});font-weight:100 900}
@font-face{font-family:"Instrument Sans";src:url(${letters(NEXT + 'ui/desk/look/fonts/instrument-sans.woff2')});font-weight:400 700;font-stretch:75% 100%}
@font-face{font-family:GlassKeys;src:url(${letters(NEXT + 'ui/glass/glass.woff2')});font-weight:200 900;font-stretch:75% 125%}
@font-face{font-family:GlassKeys;src:local('LucidaGrande');font-weight:200 499;font-stretch:75% 125%;unicode-range:U+21B5,U+2318}
@font-face{font-family:GlassKeys;src:local('LucidaGrande-Bold');font-weight:500 900;font-stretch:75% 125%;unicode-range:U+21B5,U+2318}
@font-face{font-family:Keys;src:local('LucidaGrande');font-weight:100 499;unicode-range:U+2190-21FF,U+2318,U+2325,U+2060}
@font-face{font-family:Keys;src:local('LucidaGrande-Bold');font-weight:500 900;unicode-range:U+2190-21FF,U+2318,U+2325,U+2060}
@font-face{font-family:Wide;src:local('PingFangSC-Medium'),local('PingFangSC-Regular');font-weight:100 900;unicode-range:U+3000}
body{margin:20px;background:#0b0c0d;color:#eee;-webkit-font-smoothing:antialiased}p{margin:0;font-size:12.5px;line-height:18px}kbd{font-size:10.5px;line-height:16px;font-weight:500}`;
mkdirSync('ruler-out', { recursive: true });
const rows = [];
for (const [name, today, next, text, weight] of CASES) {
  const pictures = [],
    widths = [];
  for (const [which, family] of [
    ['today', today],
    ['new', next],
  ]) {
    const took = [];
    let fonts = '';
    for (let time = 0; time < 2; time++) {
      const browser = await chromium.launch({ channel: 'chromium' });
      const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 300, height: 90 } });
      await page.setContent(
        `<!doctype html><html lang="en"><style>${css}</style><body><p style="font-family:Glass">Search 12</p><p style="font-family:GlassKeys">Search 12</p><p style="font-family:'Instrument Sans'">Search 12</p>`,
      );
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(80);
      took.push(
        await page.evaluate(
          ([family, words, weight]) => {
            const box = document.createElement('div');
            box.style.cssText = 'padding:4px;display:inline-block';
            const kbd = document.createElement('kbd');
            kbd.style.fontFamily = family;
            kbd.style.fontWeight = weight;
            kbd.textContent = words;
            box.append(kbd);
            document.body.replaceChildren(box);
            const from = performance.now();
            box.getBoundingClientRect();
            return performance.now() - from;
          },
          [family, text, weight],
        ),
      );
      if (time === 1) {
        await page.waitForTimeout(60); // a font of the machine named by a rule may come a moment later
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('DOM.enable');
        await cdp.send('CSS.enable');
        const { root } = await cdp.send('DOM.getDocument');
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'kbd' });
        fonts = (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts
          .map((f) => `${f.familyName} / ${f.postScriptName}×${f.glyphCount}`)
          .join(' + ');
        widths.push(await page.evaluate(() => document.querySelector('kbd').getBoundingClientRect().width));
        pictures.push(
          (await page.locator('div').screenshot({ path: `ruler-out/${name.replace(/\W+/g, '-')}-${which}.png` })).toString('base64'),
        );
      }
      await browser.close();
    }
    const row = `${name.padEnd(18)} ${which.padEnd(6)} ${took.map((ms) => ms.toFixed(1).padStart(7)).join(' ')} ms  ${fonts}`;
    rows.push(row);
    console.log(row);
  }
  const row = `${''.padEnd(18)} the same picture: ${pictures[0] === pictures[1] ? 'yes' : 'NO'}, widths ${widths.join(' and ')}`;
  rows.push(row);
  console.log(row);
}
writeFileSync('ruler-out/letters.txt', rows.join('\n') + '\n');
