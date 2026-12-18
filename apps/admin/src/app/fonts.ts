import type { CSSProperties } from 'react';
import { Inter, JetBrains_Mono } from 'next/font/google';

const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--adm-font-body' });

const mono = JetBrains_Mono({ subsets: ['latin'], display: 'swap', variable: '--adm-font-mono' });

const LOADED_FONTS = [inter, mono];

export const fontClassName = LOADED_FONTS.map((font) => font.variable).join(' ');

const FONT_ROLES = {
  '--if-font-display': "var(--adm-font-body), 'Inter', system-ui, sans-serif",
  '--if-font-body': "var(--adm-font-body), 'Inter', system-ui, -apple-system, sans-serif",
  '--if-font-mono': "var(--adm-font-mono), ui-monospace, 'SF Mono', Menlo, monospace",
} as const satisfies Record<`--if-font-${string}`, string>;

export const fontRoleStyle = FONT_ROLES as CSSProperties;
