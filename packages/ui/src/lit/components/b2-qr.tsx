import * as React from 'react';
import { encodeQr, qrPath, type QrEcc } from '../../qr-encode.js';
import type { DataMarks } from './b2-table.js';

export function QrCode({
  value,
  label,
  failed,
  size = 'md',
  ecc = 'M',
  showValue = false,
  marks,
}: {
  value: string;
  label: string;
  failed: React.ReactNode;
  size?: 'sm' | 'md';
  ecc?: QrEcc;
  showValue?: boolean;
  marks?: DataMarks;
}) {
  const drawn = React.useMemo(() => {
    try {
      return qrPath(encodeQr(value, ecc), 4);
    } catch {
      return null;
    }
  }, [value, ecc]);
  if (!drawn)
    return (
      <p className="lt-qr-failed" role="alert" {...marks}>
        {failed}
      </p>
    );
  return (
    <figure className="lt-qr" data-size={size} data-value={value} {...marks}>
      <svg viewBox={`0 0 ${drawn.size} ${drawn.size}`} role="img" aria-label={label} shapeRendering="crispEdges">
        <rect
          className="lt-qr-ground"
          width={drawn.size}
          height={drawn.size}
          fill="white" // look-drift-allow: a scanner needs the fixed light ground in the drawing itself, outside the page's CSS
        />
        <path
          className="lt-qr-modules"
          d={drawn.d}
          fill="black" // look-drift-allow: a scanner needs the fixed dark modules in the drawing itself, outside the page's CSS
        />
      </svg>
      {showValue ? (
        <figcaption className="lt-qr-value" dir="ltr">
          {value}
        </figcaption>
      ) : null}
    </figure>
  );
}

export { encodeQr, qrCapacity, qrPath, type QrEcc } from '../../qr-encode.js';
