const POINT_STEPS = [
  [2 * 86_400_000, '5m', 300_000],
  [32 * 86_400_000, '1h', 3_600_000],
  [400 * 86_400_000, '1d', 86_400_000],
  [Infinity, '1w', 7 * 86_400_000],
];

export function valueOverTime({ from } = {}, { now, end, move }) {
  const start = Date.parse(from ?? new Date(now - 86_400_000).toISOString());
  const [, interval, step] = POINT_STEPS.find(([span]) => now - start <= span);
  const count = Math.max(2, Math.floor((now - start) / step) + 1);
  const points = Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1);
    const turn = Math.sin(t * 14) * 0.0011 + Math.sin(t * 39 + 1) * 0.0007 + Math.sin(t * 83) * 0.0002;
    const value = i === count - 1 ? end : (end / (1 + move)) * (1 + move * t + turn * Math.min(1, 12 * (1 - t)));
    return { at: new Date(now - (count - 1 - i) * step).toISOString(), valueUsd: value.toFixed(2), missing: [] };
  });
  const opening = points[0].valueUsd;
  return {
    from: new Date(start).toISOString(),
    to: new Date(now).toISOString(),
    interval,
    points,
    bridge: {
      openingUsd: opening,
      depositsUsd: '0',
      withdrawalsUsd: '0',
      feesUsd: '0',
      otherFlowsUsd: '0',
      flowFree: true,
      marketMoveUsd: (end - Number(opening)).toFixed(2),
      closingUsd: end.toFixed(2),
      missing: [],
    },
  };
}
