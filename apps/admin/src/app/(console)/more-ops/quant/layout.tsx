import type { ReactNode } from 'react';
import '@/app/kit.css';

export default function QuantLayout({ children }: { children: ReactNode }) {
  return <div className="if-app min-h-[calc(100vh-64px)] bg-bg text-fg">{children}</div>;
}
