// A portable TEST receipt. Only the requested market. Remove all identifiers and keep relative times.
import { fmt } from './book.mjs';
export function picture(name, symbol, raw, b, v) {
  if (process.env.PICTURES !== 'test') return;
  const clock = Date.parse(raw.fills.at(-1).filledAt);
  const fills = raw.fills.filter((x) => x.symbol === symbol);
  const start = fills.findLastIndex((x) => x.positionBefore === 0n);
  const slice = fills.slice(start);
  const ids = new Map();
  const position = v.positions.find((p) => p.symbol === symbol);
  const p = b.held.get(symbol);
  const parts = slice.map((x) => {
    const ref = x.venueClientOrderId ?? x.fillId;
    if (!ids.has(ref)) ids.set(ref, ids.size);
    const { side, amount, price, role, venueFee, builderFee, feeAsset, realisedPnl, positionBefore } = x;
    return [
      ids.get(ref),
      Date.parse(x.filledAt) - clock,
      side,
      amount,
      price,
      role,
      venueFee,
      builderFee,
      feeAsset,
      realisedPnl,
      positionBefore,
    ];
  });
  const funding = raw.funding
    .filter((x) => x.symbol === symbol && Date.parse(x.periodAt) >= Date.parse(slice[0].filledAt))
    .map((x) => [Date.parse(x.periodAt) - clock, x.side, x.size, x.markPrice, x.rate, x.amount]);
  const held =
    position &&
    Object.fromEntries(
      [
        'size',
        'entryPrice',
        'markPrice',
        'unrealisedPnl',
        'marginMode',
        'margin',
        'leverageBps',
        'liquidationPrice',
        'maintenanceMargin',
        'side',
      ].map((k) => [k, position[k]]),
    );
  const ended = b.ended
    .filter((t) => t.m === symbol)
    .slice(-2)
    .map((t) => t.net);
  console.log(
    'picture',
    JSON.stringify(
      {
        name,
        symbol,
        parts,
        funding,
        held,
        ended,
        net: p && p.closed - p.fees + p.paid,
        closed: p?.closed,
        fees: p?.fees,
        paid: p?.paid,
        open: p?.pnl,
      },
      (_, v) => (typeof v === 'bigint' ? fmt(v) : v),
    ),
  );
}
