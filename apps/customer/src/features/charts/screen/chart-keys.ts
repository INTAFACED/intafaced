export interface LogicalRange {
  from: number;
  to: number;
}

export interface ViewScale {
  getVisibleLogicalRange(): LogicalRange | null;
  setVisibleLogicalRange(range: LogicalRange): void;
  fitContent(): void;
}

const PAN_BARS = 10;
const VIEW_KEYS = new Set(['ArrowLeft', 'ArrowRight', '+', '=', '-', '_', 'Home']);

export function keyedRange(key: string, range: LogicalRange): LogicalRange | null {
  const width = range.to - range.from;
  if (key === 'ArrowLeft') return { from: range.from - PAN_BARS, to: range.to - PAN_BARS };
  if (key === 'ArrowRight') return { from: range.from + PAN_BARS, to: range.to + PAN_BARS };
  if (key === '+' || key === '=') return { from: range.to - Math.max(10, width * 0.8), to: range.to };
  if (key === '-' || key === '_') return { from: range.to - width * 1.25, to: range.to };
  return null;
}

export function viewKeys(nextFrame: (run: () => void) => void) {
  let asked: LogicalRange | null = null;
  let fitting = false;
  const press = (scale: ViewScale, key: string): boolean => {
    if (!VIEW_KEYS.has(key)) return false;
    if (fitting) {
      nextFrame(() => press(scale, key));
      return true;
    }
    const range = asked ?? scale.getVisibleLogicalRange();
    if (!range) return false;
    if (key === 'Home') {
      asked = null;
      fitting = true;
      scale.fitContent();
      nextFrame(() => {
        fitting = false;
      });
      return true;
    }
    const next = keyedRange(key, range)!;
    scale.setVisibleLogicalRange(next);
    asked = next;
    nextFrame(() => {
      if (asked === next) asked = null;
    });
    return true;
  };
  return press;
}
