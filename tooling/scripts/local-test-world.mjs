/** Sizes a TEST limit order below the last price, in exact decimals. */

function toScaled(str, dp) {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(str));
  if (!m) throw new Error(`not a plain decimal: "${str}"`);
  const frac = (m[3] ?? '').padEnd(dp, '0').slice(0, dp);
  const v = BigInt(m[2]) * 10n ** BigInt(dp) + BigInt(frac || '0');
  return m[1] ? -v : v;
}
function fromScaled(v, dp) {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(dp);
  const whole = abs / base;
  const frac = dp === 0 ? '' : (abs % base).toString().padStart(dp, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}
function shiftPrice(price, bps, decimals) {
  const dp = Math.max(decimals, 8);
  const scaled = (toScaled(price, dp) * BigInt(10_000 + bps)) / 10_000n;
  const unit = 10n ** BigInt(dp - decimals);
  return fromScaled((scaled / unit) * unit, dp);
}

export function planRestingBuy({ last, bpsBelow, notionalTarget, pricePrecision, amountPrecision, minAmount, minCost }) {
  const pdp = pricePrecision.includes('.') ? pricePrecision.split('.')[1].length : 0;
  const adp = amountPrecision.includes('.') ? amountPrecision.split('.')[1].length : 0;
  const price = shiftPrice(last, -bpsBelow, pdp);
  const dp = 18;
  let amount = (toScaled(notionalTarget, dp) * 10n ** BigInt(dp)) / toScaled(price, dp);
  const lot = 10n ** BigInt(dp - adp);
  amount = (amount / lot) * lot;
  if (amount < toScaled(minAmount, dp)) amount = toScaled(minAmount, dp);
  const cost = (amount * toScaled(price, dp)) / 10n ** BigInt(dp);
  if (cost < toScaled(minCost ?? '0', dp)) throw new Error(`notional ${fromScaled(cost, dp)} is under the market minimum ${minCost}`);
  return { price, amount: fromScaled(amount, dp) };
}
