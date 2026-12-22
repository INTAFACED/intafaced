import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

const CANDLES = /\/api\/v1\/venue\/candles\?/;

export const venueAnswersCandlesAfter = (page, ms) =>
  page.route(CANDLES, async (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    await new Promise((done) => setTimeout(done, ms));
    await route.fulfill({ status: answer.status, json: answer.json }).catch(() => {});
  });

export const watchMarketChange = (page, to, pricesOf) =>
  page.evaluate(
    ([target, ranges]) => {
      const frames = [];
      let from = null;
      const marketAt = (price) => Object.keys(ranges).find((one) => price >= ranges[one][0] && price <= ranges[one][1]) ?? `price ${price}`;
      window.addEventListener('pointerdown', () => (from ??= performance.now()), { capture: true, once: true });
      const boxOf = (one) => one?.getBoundingClientRect() ?? null;
      const cover = (a, b) => a && b && a.width > 0 && b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const read = () => {
        const panel = document.querySelector('[data-testid="perps-chart"]');
        const plot = panel?.querySelector('[data-testid="pc-host"]') ?? null;
        const drawn = window.__drawnCharts.findLast((one) => one.element === plot && plot !== null);
        const main = drawn?.chart
          .panes()[0]
          ?.getSeries()
          .find((one) => one.seriesType() === 'Candlestick');
        const last = main?.data().at(-1);
        const marks = [...(panel?.querySelectorAll('[data-testid^="exit-line-"]') ?? [])];
        frames.push({
          at: from === null ? null : performance.now() - from,
          named: panel?.querySelector('input.chart-symbol')?.value ?? null,
          candles: last === undefined ? null : marketAt(last.close),
          lines: [...new Set((main?.priceLines() ?? []).map((one) => marketAt(one.options().price)))],
          marks: [...new Set(marks.flatMap((one) => (one.getAttribute('aria-label') ?? '').match(/[A-Z]+-PERP/) ?? []))],
          covered: marks.some((one) =>
            [...(panel?.querySelectorAll('.order-bar button') ?? [])].some((key) => cover(boxOf(one), boxOf(key))),
          ),
          ticket: document.querySelector('[data-testid="perps-ticket"] input.chart-symbol, [data-testid="perps-ticket"] .pd-panel-head input')?.value ?? null,
        });
        if (window.__marketFrames === frames) requestAnimationFrame(read);
      };
      window.__marketFrames = frames;
      window.__marketChanged = new Promise((done) => {
        const check = () => {
          const now = frames.at(-1);
          if (now && now.at !== null && now.named === target && now.candles === target) return requestAnimationFrame(() => requestAnimationFrame(done));
          requestAnimationFrame(check);
        };
        check();
      });
      read();
    },
    [to, pricesOf],
  );

export async function marketChanged(page, to) {
  const frames = await page.evaluate(async () => {
    await window.__marketChanged;
    const seen = window.__marketFrames;
    window.__marketFrames = null;
    return seen;
  });
  const after = frames.filter((frame) => frame.at !== null);
  const named = after.find((frame) => frame.named === to).at;
  const drawn = after.find((frame) => frame.named === to && frame.candles === to).at;
  const renamed = after.filter((frame) => frame.named === to);
  return { frames: after, named, drawn, blank: drawn - named, renamed };
}
