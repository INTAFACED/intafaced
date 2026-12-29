// 10,000 made-up fills = 5,000 real round trips in ten markets, and 1,000 waiting orders. Nothing here is anybody's.
export function heavy(rec, kind = 'plain') {
  const at0 = rec.at;
  let s = 77;
  const rnd = () => (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  const markets = [
    ['BTC-PERP', 49300, '0.02'],
    ['ETH-PERP', 1580, '0.5'],
    ['SOL-PERP', 60.2, '8'],
    ['HYPE-PERP', 24.5, '6'],
    ['XRP-PERP', 2.15, '120'],
    ['S-PERP', 0.55, '200'],
    ['NEAR-PERP', 4.1, '50'],
    ['TAO-PERP', 380, '0.4'],
    ['ZEC-PERP', 48, '4'],
    ['ARB-PERP', 0.72, '150'],
  ];
  const key = (start) => Object.keys(rec.answers).find((k) => k.startsWith(start));
  const fills = [],
    span = (kind === 'week' ? 6.5 : 30) * 864e5;
  for (let i = 0; i < 10_000; i++) {
    const [symbol, base, amt0] = markets[(i >> 1) % 10],
      closes = i % 2 === 1;
    const varied = kind === 'varied' || kind === 'week',
      amt = varied ? String(+(+amt0 * (1 + ((i >> 1) % 97) / 10)).toFixed(3)) : amt0;
    const px = (base * (1 + (((i * 37) % 100) - 50) * 0.0004)).toFixed(base < 10 ? 4 : 2);
    fills.push({
      fillId: `heavy:rt:${i + 1}`,
      venueClientOrderId: `0x3${String(varied ? (i >> 1) - ((i >> 1) % 1) + (closes ? 5e6 : 0) : i + 1).padStart(31, '0')}`,
      symbol,
      side: closes ? 'sell' : 'buy',
      price: px,
      amount: amt,
      role: i % 3 ? 'taker' : 'maker',
      venueFee: varied ? (rnd() * 3).toFixed(6) : '0.125000',
      builderFee: varied ? (rnd() * 0.4).toFixed(6) : '0.015000',
      feeAsset: 'USDC',
      realisedPnl: closes ? (varied ? ((rnd() - 0.48) * 900).toFixed(6) : ((((i * 19) % 200) - 95) * 0.35).toFixed(4)) : null,
      filledAt: new Date(at0 - span + Math.floor((i / 10_000) * (span - 60_000))).toISOString(),
      positionBefore: closes ? amt : '0',
      origin: closes && i % 7 === 0 ? 'stop' : 'user',
    });
  }
  const f = rec.answers[key('GET /api/v1/venue/fills?')];
  f.body = { ...f.body, value: fills };
  return rec;
}
