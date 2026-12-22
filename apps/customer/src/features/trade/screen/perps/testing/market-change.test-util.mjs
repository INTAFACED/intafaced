import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

const CANDLES = /\/api\/v1\/venue\/candles\?/;

export const venueAnswersCandlesAfter = (page, waiting) =>
  page.route(CANDLES, async (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    await waiting(new URL(r.url()).searchParams.get('symbol'));
    await route.fulfill({ status: answer.status, json: answer.json }).catch(() => {});
  });

export const afterMs = (ms) => () => new Promise((done) => setTimeout(done, ms));

export const candlesOf = (page, symbol) =>
  page.waitForResponse((answer) => CANDLES.test(answer.url()) && new URL(answer.url()).searchParams.get('symbol') === symbol);

export const watchMarketChange = (page, pricesOf) =>
  page.evaluate((ranges) => {
    const frames = [];
    let from = null;
    const marketAt = (price) => Object.keys(ranges).find((one) => price >= ranges[one][0] && price <= ranges[one][1]) ?? `price ${price}`;
    window.addEventListener('pointerdown', () => (from ??= performance.now()), { capture: true, once: true });
    const boxOf = (one) => one.getBoundingClientRect();
    const cover = (a, b) => a.width > 0 && b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const chartNow = () => document.querySelector('[data-testid="perps-chart"]');
    const first = chartNow()?.querySelector('[data-testid="pc-host"]') ?? null;
    const read = () => {
      const panel = chartNow();
      const plot = panel?.querySelector('[data-testid="pc-host"]') ?? null;
      const drawn = plot ? window.__drawnCharts.findLast((one) => one.element === plot) : undefined;
      const main = drawn?.chart
        .panes()[0]
        ?.getSeries()
        .find((one) => one.seriesType() === 'Candlestick');
      const bars = main?.data() ?? [];
      const marks = [...(panel?.querySelectorAll('[data-testid^="exit-line-"]') ?? [])];
      const keys = [...(panel?.querySelectorAll('.order-bar button') ?? [])];
      const ticket = document.querySelector('[data-testid="perps-ticket"]');
      frames.push({
        at: from === null ? null : performance.now() - from,
        named: panel?.querySelector('input.chart-symbol')?.value ?? null,
        candles: bars.length === 0 ? null : marketAt(bars.at(-1).close),
        samePlot: plot === first,
        lines: [...new Set((main?.priceLines() ?? []).map((one) => marketAt(one.options().price)))],
        marks: [...new Set(marks.flatMap((one) => (one.getAttribute('aria-label') ?? '').match(/[A-Z]+-PERP/) ?? []))],
        covered: marks.some((mark) => keys.some((key) => cover(boxOf(mark), boxOf(key)))),
        ticket: ticket?.querySelector('.pd-panel-head input')?.value ?? null,
      });
      if (window.__marketFrames === frames) requestAnimationFrame(read);
    };
    window.__marketFrames = frames;
    read();
  }, pricesOf);

export async function marketChanged(page, to) {
  const frames = await page.evaluate(async (target) => {
    const nextFrame = () => new Promise(requestAnimationFrame);
    const drawn = () => window.__marketFrames.some((one) => one.at !== null && one.named === target && one.candles === target);
    while (!drawn()) await nextFrame();
    for (let settling = 0; settling < 6; settling += 1) await nextFrame();
    const seen = window.__marketFrames;
    window.__marketFrames = null;
    return seen;
  }, to);
  const renamed = frames.filter((frame) => frame.at !== null && frame.named === to);
  const named = renamed[0].at;
  const drawn = renamed.find((frame) => frame.candles === to).at;
  return { renamed, named, drawn, blank: drawn - named };
}
