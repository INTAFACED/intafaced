export const BANNER_NAME = 'TEST network';

export const BANNER_WORDS = 'Test prices, test USDC, not real money';

export const BANNER_TEXT = `${BANNER_NAME} ${BANNER_WORDS}`;

export const BANNER_ID = 'local-test-stack-banner';

const WARN = 'var(--lit-warn-text,#f2c14e)'; // look-drift-allow: the kit's TEST amber, with its dark value before the kit's styles load
const PAGE = 'var(--lit-page,#07080c)'; // look-drift-allow: the kit's page, with its dark value before the kit's styles load
const TEXT_2 = 'var(--lit-text-2,#aab1c2)'; // look-drift-allow: the kit's grey, with its dark value before the kit's styles load

export const BANNER_HTML =
  `<style>body{padding-top:28px !important}` + // look-drift-allow: room for the TEST bar's fixed strip
  `#${BANNER_ID} b{font-weight:500}` + // look-drift-allow: the drawn bar's name weight
  `#${BANNER_ID} span{color:color-mix(in srgb,${WARN} 70%,${TEXT_2});overflow:hidden;text-overflow:ellipsis}</style>` + // look-drift-allow: the drawn bar's words
  `<div id="${BANNER_ID}" role="status" translate="no" style="position:fixed;top:0;left:0;right:0;height:28px;box-sizing:border-box;z-index:2147483647;` + // look-drift-allow: the TEST bar's fixed strip
  `display:flex;align-items:center;justify-content:center;gap:8px;padding:0 16px;white-space:nowrap;overflow:hidden;` + // look-drift-allow: the drawn bar's spacing
  `background:color-mix(in srgb,${WARN} 7%,${PAGE});border-bottom:1px solid color-mix(in srgb,${WARN} 22%,transparent);color:${WARN};` + // look-drift-allow: the drawn bar's tones
  `font:400 13px/18px var(--lit-font-ui,system-ui,sans-serif);text-align:center;` + // look-drift-allow: the drawn bar's label size
  `pointer-events:none;user-select:none">` +
  `<i aria-hidden="true" style="flex:none;width:6px;height:6px;border-radius:50%;background:${WARN}"></i>` + // look-drift-allow: the drawn bar's dot
  `<b>${BANNER_NAME}</b> <span>${BANNER_WORDS}</span></div>`;

export function moneyMode(env = process.env) {
  const value = (env.VITE_MONEY ?? '').trim();
  if (value === '' || value === 'test') return 'test';
  if (value === 'real') return 'real';
  throw new Error(`VITE_MONEY must be blank, "test" or "real", not "${value}"`);
}

export function withTestBanner(html, env = process.env) {
  if (moneyMode(env) === 'real') {
    if (html.includes(`id="${BANNER_ID}"`)) throw new Error('a real-money build carries the TEST banner');
    return html;
  }
  if (html.includes(`id="${BANNER_ID}"`)) return html;
  if (!/<body[^>]*>/i.test(html)) throw new Error('the page has no <body> to carry the TEST banner');
  return html.replace(/<body([^>]*)>/i, (m) => `${m}${BANNER_HTML}`);
}

export function testBanner(env = process.env) {
  return { name: 'intafaced-test-banner', transformIndexHtml: (html) => withTestBanner(html, env) };
}
