/**
 * One sheet of glass over whatever page stands: the door and the wallets lie on it. On the Mac it is the sheet Home opens over itself, in the liquid
 * of that Home. On the phone it is the one that comes from below, over the keyboard while somebody types. Where no liquid stands yet, or none
 * at all, as on the desk, it frosts by itself, so it never waits for a picture.
 */
import { lazy, Suspense, useEffect, useRef, type CSSProperties, type HTMLAttributes, type JSX, type ReactNode } from 'react';
import { useLens, useStanding } from '../glass/lens.tsx';
import { useWake } from '../glass/wake.ts';
import { useKeyboard } from '../phone/keyboard.ts';
import '../glass/glass.css';
import '../glass/press.css';
import './over.css';

interface Props extends HTMLAttributes<HTMLDivElement> {
  /** Nothing stands behind it yet. */ alone?: boolean;
  children: ReactNode;
}
export const Over = ({ alone = false, ...is }: Props): JSX.Element =>
  document.documentElement.hasAttribute('data-phone') ? <FromBelow alone={alone} {...is} /> : <InTheMiddle {...is} />;

function InTheMiddle({ children, ...is }: Omit<Props, 'alone'>): JSX.Element {
  useWake();
  const lens = useLens<HTMLDivElement>(12, 26, 60, useStanding());
  return (
    <div ref={lens.ref} className="sheet ov-sheet" style={lens.style} {...is}>
      {lens.filter}
      {children}
    </div>
  );
}
const Lens = lazy(() => import('../phone/lens.tsx').then((m) => ({ default: m.Lens })));
function FromBelow({ alone, children, ...is }: Props): JSX.Element {
  const box = useRef<HTMLDivElement>(null),
    { types, lift, pan } = useKeyboard(),
    over: CSSProperties | undefined =
      types && (lift || pan)
        ? { bottom: lift + 6, maxHeight: `calc(100% - ${lift + pan + 14}px - env(safe-area-inset-top, 0px))` }
        : undefined;
  // The field that is typed in stays whole when the keyboard takes its part of the page.
  useEffect(() => {
    if (types && box.current?.contains(document.activeElement))
      (document.activeElement!.closest('.dr-field,.dr-digits') ?? document.activeElement!).scrollIntoView({ block: 'nearest' });
  }, [types, lift]);
  return (
    <div ref={box} className="ov-sheet ov-low" style={over} {...is}>
      {alone ? null : (
        <Suspense fallback={null}>
          <Lens sheet edge={18} />
        </Suspense>
      )}
      {children}
    </div>
  );
}
