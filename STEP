/* oxlint-disable no-undef -- t, page, kit and print are handed to a walk step by tooling/walk/machine.mjs */
// A step for tooling/walk/walk.mjs, which gives it t, page, user, open, kit and print: it makes recording.json.br new (README.md).
const { pathToFileURL } = await import('node:url');
const { writeFileSync } = await import('node:fs');
const near = (file) => import(pathToFileURL(`${process.cwd()}/apps/customer/${file}`).href);
const desk = await near('tests/real-app/next-front.mjs');
const { packed, record } = await near('speed/record.mjs');

// Somebody who trades: three trades with their stops, one of them with a target, an order that waits, and a trade that is over.
const trades = [
  { market: 'BTC-PERP', side: 'long', size: '0.02', under: 0.955, over: 1.075 },
  { market: 'ETH-PERP', side: 'long', size: '0.5', under: 0.95 },
  { market: 'SOL-PERP', side: 'short', size: '8', under: 1.07, over: null, closes: true },
  { market: 'HYPE-PERP', side: 'long', size: '6', under: 0.94 },
  { market: 'BTC-PERP', side: 'long', size: '0.01', at: 0.973, under: 0.945 },
];
const round = (n) => String(Number(n.toPrecision(3)));
for (const { market, side, size, under, over, at, closes } of trades) {
  await page.goto(`${kit.PUBLIC}/trade/futures?symbol=${market}`);
  await t.settle();
  const said = await page.locator('section.strip').innerText();
  const price = Number(/\d[\d,]*(?:\.\d+)?/.exec(said.slice(said.indexOf('PERP') + 4))[0].replaceAll(',', ''));
  const order = {
    market,
    side,
    size,
    stop: round(price * under),
    ...(over && { target: round(price * over) }),
    ...(at && { price: round(price * at) }),
  };
  await desk.fillTicket(page, order);
  const trade = desk.theTrade(page);
  const { sends, words } = await desk.review(trade);
  if (!sends) throw new Error(`${market}: ${words}`);
  await desk.send(trade);
  print(market, (await desk.answer(trade)).result);
  await desk.windowsAway(page);
  if (!closes) continue;
  const all = desk.closeAll(page, market);
  await desk.review(all);
  await desk.send(all);
  print(market, 'closed:', (await desk.answer(all)).result);
}
const phone = await home('phone');
const [laptopVisitor, phoneVisitor] = [await kit.openTester({ size: 'laptop' }), await kit.openTester({ size: 'phone' })];
const recording = await record({
  pages: { laptop: page, phone: phone.page },
  visitor: { laptop: laptopVisitor.page, phone: phoneVisitor.page },
  origin: kit.PUBLIC,
  wait: kit.wait,
  print,
});
const file = packed(recording);
// Beside the answer, so that it comes back with it.
writeFileSync(`${kit.here.out}/recording.json.br`, file);
print(`${Object.keys(recording.answers).length} answers, ${Math.round(file.length / 1000)} kB`);
