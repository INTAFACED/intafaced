import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useVenueMark, type Decimal } from '../../../../data';

const cells = new Map<Element, (seen: boolean) => void>();
let eye: IntersectionObserver | null = null;
function watchSeen(cell: Element, tell: (seen: boolean) => void): () => void {
  eye ??= new IntersectionObserver((entries) => entries.forEach((entry) => cells.get(entry.target)?.(entry.isIntersecting)));
  const watching = eye;
  cells.set(cell, tell);
  watching.observe(cell);
  return () => {
    cells.delete(cell);
    watching.unobserve(cell);
  };
}
const canWatch = () => typeof IntersectionObserver !== 'undefined';

export function LiveMark({
  symbol,
  read,
  className,
  children,
}: {
  symbol: string;
  className?: string;
  read: Decimal | null;
  children: (price: Decimal | null) => ReactNode;
}) {
  const cell = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(() => !canWatch());
  useLayoutEffect(() => (cell.current && canWatch() ? watchSeen(cell.current, setSeen) : undefined), []);
  const price = useVenueMark(seen ? symbol : null, read);
  return (
    <span ref={cell} className={className}>
      {children(price)}
    </span>
  );
}
