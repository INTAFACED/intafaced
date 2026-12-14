export const BANNER_NAME = 'TEST network';

export const BANNER_WORDS = 'Test prices, test USDC, not real money';

export const BANNER_TEXT = `${BANNER_NAME} ${BANNER_WORDS}`;

export const BANNER_ID = 'local-test-stack-banner';

// Hidden test-mode marker replaces the visible TEST network banner (project-state decision PR #4930).
export const BANNER_MARKER = 'data-money-mode="test"';

export const BANNER_HTML = `<div id="${BANNER_ID}" hidden aria-hidden="true" ${BANNER_MARKER}></div>`;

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
