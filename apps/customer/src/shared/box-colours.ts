/**
 * The colours a chart draws with, read from the box it draws in, never from the page root: a chart inside a part of the
 * page that re-values the colour roles (`data-palette='lime-a'`, the new perp desk) draws that part's colours, and one
 * outside draws the look's (intafaced issue 11370). The canvas takes no CSS, so every chart reads its tokens here.
 *
 * With no box yet, the page root. A token that is not set reads empty, and so does every token outside a browser.
 *
 * A token written as a newer colour function (the kit's `color-mix(...)` roles) is handed back as `rgba(...)`: the chart
 * library parses only hex, `rgb()`, `hsl()` and named colours, and throws "Failed to parse color" on anything else.
 */
export function boxColours(box: Element | null | undefined): (token: string) => string {
  if (typeof document === 'undefined') return () => '';
  const css = getComputedStyle(box ?? document.documentElement);
  return (token) => chartColour(css.getPropertyValue(token).trim());
}

/** Colours the chart library reads as they are: hex, `rgb()`, `rgba()`, `hsl()`, `hsla()` and a bare name. */
const PARSEABLE = /^(#[0-9a-f]+|(rgba?|hsla?)\(.*\)|[a-z]+)$/i;

let painter: CanvasRenderingContext2D | null | undefined;

/**
 * One pixel painted with the colour and read back, as the browser itself resolves it; the value unchanged with no canvas,
 * or when the canvas rejects it (a rejected value leaves the fill as it was, so set over two different fills it reads back as each).
 */
function chartColour(value: string): string {
  if (value === '' || PARSEABLE.test(value)) return value;
  if (painter === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    try {
      painter = canvas.getContext('2d', { willReadFrequently: true });
    } catch {
      painter = null;
    }
  }
  if (!painter) return value;
  painter.fillStyle = '#000';
  painter.fillStyle = value;
  const overBlack = painter.fillStyle;
  painter.fillStyle = '#fff';
  painter.fillStyle = value;
  if (painter.fillStyle !== overBlack) return value;
  painter.clearRect(0, 0, 1, 1);
  painter.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = painter.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(((a ?? 0) / 255) * 1000) / 1000})`;
}
