import type { ReactNode } from 'react';

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl ';
export function K({ children }: { children: ReactNode }) {
  const signs = (Array.isArray(children) ? children : [children]).join('');
  const parts = signs.startsWith(MOD) && signs.length > MOD.length ? [MOD.trim(), signs.slice(MOD.length)] : [signs];
  return (
    <span className="bx-signs">
      {parts.map((part) => (
        <kbd key={part}>{part}</kbd>
      ))}
    </span>
  );
}
