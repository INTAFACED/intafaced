export function boxColours(box: Element | null | undefined): (token: string) => string {
  if (typeof document === 'undefined') return () => '';
  const css = getComputedStyle(box ?? document.documentElement);
  return (token) => chartColour(css.getPropertyValue(token).trim());
}

const PARSEABLE = /^(#[0-9a-f]+|(rgba?|hsla?)\(.*\)|[a-z]+)$/i;

let painter: CanvasRenderingContext2D | null | undefined;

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
  painter.clearRect(0, 0, 1, 1);
  painter.fillStyle = value;
  painter.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = painter.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(((a ?? 0) / 255) * 1000) / 1000})`;
}
