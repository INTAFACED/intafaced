/**
 * Where the price scale's labels end up. The chart library (Lightweight Charts 5.2.1, the vendored build) moves labels
 * apart when their prices are close, outward from a centre, but tells nobody where each one went. This is its rule, so
 * what is laid over one label sits exactly on it.
 */
export interface StackedLabel {
  /** Its price's own place, in pixels from the pane's top. */
  at: number;
  /** Where it is drawn. */
  y: number;
}

export interface StackedPane {
  height: number;
  labelHeight: number;
  /** The place of the first series on the scale: labels move away from it. */
  centre: number;
}

/** Sets every label's `y`. */
export function stackLabels(labels: readonly StackedLabel[], pane: StackedPane): void {
  const half = Math.floor(pane.labelHeight / 2);
  for (const label of labels) {
    label.y = label.at;
    if (label.at > -half && label.at < half) label.y = half;
    if (label.at > pane.height - half && label.at < pane.height + half) label.y = pane.height - half;
  }
  const upper = labels.filter((l) => l.at <= pane.centre).sort((a, b) => b.at - a.at);
  const lower = labels.filter((l) => l.at > pane.centre);
  if (upper[0] && lower.length > 0) lower.push(upper[0]);
  lower.sort((a, b) => a.at - b.at);
  spread(upper, 1, pane);
  spread(lower, -1, pane);
}

/** Moves each label off the one before it, up (1) or down (-1); past the pane's edge, the run gives back what room it has. */
function spread(labels: readonly StackedLabel[], up: 1 | -1, { height, labelHeight }: StackedPane): void {
  const first = labels[0];
  if (!first) return;
  let runStart = 0;
  let room = Math.max(0, up === 1 ? height / 2 - (first.y - labelHeight / 2) : first.y - labelHeight / 2 - height / 2);
  for (let i = 1; i < labels.length; i += 1) {
    const label = labels[i]!;
    const before = labels[i - 1]!.y;
    const touches = up === 1 ? label.y > before - labelHeight : label.y < before + labelHeight;
    if (!touches) {
      runStart = i;
      room = up === 1 ? before - labelHeight - label.y : label.y - (before + labelHeight);
      continue;
    }
    label.y = before - labelHeight * up;
    const edge = label.y - (up * labelHeight) / 2;
    const past = up === 1 ? -1 - edge : edge - height;
    if ((up === 1 ? edge < 0 : edge > height) && room > 0) {
      const back = Math.min(past, room);
      for (const moved of labels.slice(runStart)) moved.y += up * back;
      room -= back;
    }
  }
}
