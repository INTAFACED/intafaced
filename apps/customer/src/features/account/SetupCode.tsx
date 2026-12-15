import { useMemo } from 'react';
import { Note, encodeQr } from '@intafaced/ui/app';

export function SetupCode({ value, label, failed, testId }: { value: string; label: string; failed: string; testId: string }) {
  const modules = useMemo(() => {
    try {
      return encodeQr(value, 'M');
    } catch {
      return null;
    }
  }, [value]);
  if (!modules) return <Note name={failed} />;
  const size = modules.length;
  return (
    <div className="app-qr" data-testid={testId} data-value={value}>
      <svg viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label={label}>
        {modules.flatMap((row, y) => row.map((on, x) => (on ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} /> : null)))}
      </svg>
    </div>
  );
}
