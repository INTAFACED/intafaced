// RULER (branch only, never merged). What one character costs that our own letters don't hold: each case in a browser of its own, since a browser searches only once.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
const letters = (file) => `data:font/woff2;base64,${readFileSync(file).toString('base64')}`;
const NEXT = 'apps/customer/src/next/';
const STACKS = {
  'Glass,sans': 'Glass, sans-serif',
  'Glass,system': 'Glass, system-ui, sans-serif',
  'Columns,Inter,system': 'Columns, Inter, system-ui, sans-serif',
  'Instrument,system': '"Instrument Sans", system-ui, sans-serif',
  'Glass,Helvetica': 'Glass, Helvetica, sans-serif',
};
const CASES = [
  ['Glass,sans', 'K'], ['Glass,system', 'K'], ['Glass,sans', '⌘K'], ['Glass,system', '⌘K'], ['Glass,Helvetica', '⌘K'],
  ['Glass,sans', '↵'], ['Glass,system', '↵'], ['Glass,sans', '→'], ['Glass,system', '→'], ['Glass,sans', '≈'], ['Glass,system', '≈'],
  ['Columns,Inter,system', '⌘K'], ['Columns,Inter,system', '↵'], ['Instrument,system', '⌘K'], ['Instrument,system', '▲'], ['Instrument,system', '↵'], ['Instrument,system', '⇧'],
  ['Instrument,system', '⌥'], ['Instrument,system', '⚠'], ['Instrument,system', '\u3000'], ['Glass,system', '\u2060'], ['Glass,system', '\u00ad'], ['Glass,system', '\u2011'], ['Glass,system', '\u200b'], ['Glass,system', '↗'],
];
const css = `@font-face{font-family:Glass;src:url(${letters(NEXT + 'ui/glass/glass.woff2')});font-weight:200 900;font-stretch:75% 125%}
@font-face{font-family:Columns;src:url(${letters(NEXT + 'ui/columns/geist.woff2')});font-weight:100 900}
@font-face{font-family:Inter;src:url(${letters(NEXT + 'base/fonts/inter.woff2')});font-weight:100 900}
@font-face{font-family:"Instrument Sans";src:url(${letters(NEXT + 'ui/desk/look/fonts/instrument-sans.woff2')});font-weight:400 700;font-stretch:75% 100%}
body{margin:20px;background:#0b0c0d;color:#eee;-webkit-font-smoothing:antialiased}p{margin:0;font-size:12.5px;line-height:18px}kbd{font-size:10.5px;line-height:16px;font-weight:500}`;
mkdirSync('ruler-out', { recursive: true });
const rows = [];
for (const [stack, text] of CASES) {
  const took = []; let fonts = '';
  for (let time = 0; time < 3; time++) {
    const browser = await chromium.launch({ channel: 'chromium' });
    const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 300, height: 90 } });
    await page.setContent(`<!doctype html><html lang="en"><style>${css}</style><body><p style="font-family:Glass">Search 12</p><p style="font-family:Columns">Search 12</p><p style="font-family:'Instrument Sans'">Search 12</p>`);
    await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(80);
    took.push(await page.evaluate(([family, words]) => {
      const kbd = document.createElement('kbd'); kbd.style.fontFamily = family; kbd.textContent = words; document.body.replaceChildren(kbd);
      const from = performance.now(); kbd.getBoundingClientRect(); return performance.now() - from;
    }, [STACKS[stack], text]));
    if (time === 2) {
      const cdp = await page.context().newCDPSession(page); await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
      const { root } = await cdp.send('DOM.getDocument'); const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'kbd' });
      fonts = (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts.map((f) => `${f.familyName}/${f.postScriptName}×${f.glyphCount}`).join(' + ');
      await page.locator('kbd').screenshot({ path: `ruler-out/${stack.replace(/\W+/g, '-')}-${[...text].map((c) => c.codePointAt(0).toString(16)).join('-')}.png` });
    }
    await browser.close();
  }
  const row = `${stack.padEnd(22)} ${[...text].map((c) => 'U+' + c.codePointAt(0).toString(16)).join(' ').padEnd(14)} ${took.map((ms) => ms.toFixed(1).padStart(7)).join(' ')} ms  ${fonts}`;
  rows.push(row); console.log(row);
}
writeFileSync('ruler-out/letters.txt', rows.join('\n') + '\n');
