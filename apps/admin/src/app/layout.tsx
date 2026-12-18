import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '@intafaced/ui/tokens.css';
import './globals.css';
import { fontClassName, fontRoleStyle } from './fonts';

export const metadata: Metadata = {
  title: 'INTAFACED · Operator Console',
  description: 'Kill-switches, launch sequence, jurisdiction matrix, ledger ops and mounted operator tools.',
  robots: { index: false, follow: false },
  icons: {
    icon: [
      { url: '/brand/favicon.svg', type: 'image/svg+xml' },
      { url: '/brand/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/brand/favicon-16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: '/brand/apple-touch-icon-180.png',
  },
};

export const viewport: Viewport = {
  colorScheme: 'dark',
  themeColor: '#090A0B',
};

export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={fontClassName} style={fontRoleStyle}>
      <body>{children}</body>
    </html>
  );
}
