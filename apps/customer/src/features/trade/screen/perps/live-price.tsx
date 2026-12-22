import { useRef, useState, type ReactNode } from 'react';
import { useVenueMark, type Decimal } from '../../../../data';
import { useInView } from '../../../../shared/in-view';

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
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  useInView(cell, setSeen);
  const price = useVenueMark(seen ? symbol : null, read);
  return (
    <span ref={cell} className={className}>
      {children(price)}
    </span>
  );
}
