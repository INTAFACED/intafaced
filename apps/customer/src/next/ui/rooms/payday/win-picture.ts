import { add, cmp } from '../../../base/dec.ts';
import { cash } from '../../columns/figure.ts';
import type { Entry } from './paid-for.ts';

/** An allowlist, never text copied from the screen. No account, merchant, memo or balance goes into the picture. */
export function sentence(lines: readonly Pick<Entry, 'part' | 'amount' | 'kind'>[], amounts: boolean): string {
  const kinds = lines.map((l) => l.kind);
  const items: string[] = [];
  for (const [kind, one, many] of [
    ['rent', 'my rent', 'rent payments'],
    ['bill', 'a bill', 'bills'],
    ['card', 'a card purchase', 'card purchases'],
    ['transfer', 'a payment', 'payments'],
  ] as const) {
    const count = kinds.filter((k) => k === kind).length;
    if (count) items.push(count === 1 ? one : many);
  }
  const list = items.length > 1 ? items.slice(0, -1).join(', ') + ' and ' + items.at(-1) : items[0];
  if (amounts) return 'I put ' + cash(lines.reduce((sum, l) => add(sum, l.part), '0')) + ' of Friday’s pay toward ' + list + '.';
  const verb = lines.some((l) => cmp(l.part, l.amount) < 0) ? 'helped cover' : 'covered';
  return 'Friday’s pay ' + verb + ' ' + list + '.';
}

/** The downloaded bytes are the preview itself. No screen capture, network resource or upload. */
export function drawSentence(words: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const light = ctx.createRadialGradient(100, 20, 0, 160, 120, 1080);
  light.addColorStop(0, '#193732');
  light.addColorStop(0.55, '#0b1819');
  light.addColorStop(1, '#060909');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#f4faf9';
  ctx.textBaseline = 'middle';
  for (let size = 78; size >= 32; size -= 2) {
    ctx.font = '500 ' + size + 'px system-ui, sans-serif';
    const lines: string[] = [];
    let row = '';
    for (const word of words.split(' ')) {
      const next = row ? row + ' ' + word : word;
      if (row && ctx.measureText(next).width > 1000) {
        lines.push(row);
        row = word;
      } else row = next;
    }
    lines.push(row);
    const step = size * 1.22;
    if (step * lines.length > 540 || lines.some((line) => ctx.measureText(line).width > 1000)) continue;
    lines.forEach((line, i) => ctx.fillText(line, 100, 360 + (i - (lines.length - 1) / 2) * step));
    return canvas.toDataURL('image/png');
  }
  return '';
}
