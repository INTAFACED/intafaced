// WebKit can cancel its own first load while switching processes for Cross-Origin-Opener-Policy
// (WebKit 325840, Playwright 42957). Intercept only the first document on a new tab and let the
// browser fetch it normally. Remove interception before continuing so assets and later reads keep
// their normal HTTP cache. No replay, change to headers, or change to the navigation deadline.
export function firstDocument(page) {
  const goto = page.goto.bind(page);
  page.goto = async (url, options) => {
    page.goto = goto;
    if (page.url() !== 'about:blank') return goto(url, options);
    const pass = async (route) => {
      await page.unroute(url, pass);
      await route.fallback();
    };
    await page.route(url, pass);
    try {
      return await goto(url, options);
    } finally {
      await page.unroute(url, pass);
    }
  };
}
