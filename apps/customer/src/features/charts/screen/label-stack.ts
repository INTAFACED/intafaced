export interface StackedLabel {
  at: number;
  y: number;
}

export interface StackedPane {
  height: number;
  labelHeight: number;
  centre: number;
}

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
  keepApart([...upper].reverse().concat(lower.filter((label) => label !== upper[0])), pane);
}

function keepApart(topDown: readonly StackedLabel[], { height, labelHeight }: StackedPane): void {
  const half = Math.floor(labelHeight / 2);
  const inView = topDown.filter((label) => label.at > -half && label.at < height + half);
  let lowest = height - half;
  for (const label of [...inView].reverse()) {
    label.y = Math.min(label.y, lowest);
    lowest = label.y - labelHeight;
  }
  let highest = half;
  for (const label of inView) {
    label.y = Math.max(label.y, highest);
    highest = label.y + labelHeight;
  }
}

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
