import { inside } from './geometry.ts';
import { tool } from './tool.ts';

export const text = tool({
  shape: 'text',
  name: 'Text',
  spots: 1,
  icon: 'M5 6V4h14v2M12 4v16M9 20h6',
  group: 'Areas',
  asks: true,
  worded: true,
  body: (px, py, [a], near, d) => inside(px, py, [a![0], a![1] - 14], [a![0] + 7 * (d.words?.length ?? 4), a![1] + 2], near),
  draw: (w, d, [a]) => w.say(d.words || 'Text', a![0], a![1] - 5, w.color, 'left', 560),
});
