import type { CSSProperties } from 'react';
import { Inter, JetBrains_Mono } from 'next/font/google';

/**
 * The console's fonts: each is downloaded at build time and served from our own origin, so no runtime font request
 * discloses operator activity. Each one publishes a CSS variable, set on <html> by `fontClassName`.
 */
const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--adm-font-body' });

const mono = JetBrains_Mono({ subsets: ['latin'], display: 'swap', variable: '--adm-font-mono' });

const LOADED_FONTS = [inter, mono];

/** The class names that publish every loaded font's variable, for <html>. */
export const fontClassName = LOADED_FONTS.map((font) => font.variable).join(' ');

/**
 * The kit's font roles as the console draws them, set on <html> so they win over the shared tokens.css stacks.
 * Each starts with a font the console loads.
 */
export const FONT_ROLES = {
  '--if-font-display': "var(--adm-font-body), 'Inter', system-ui, sans-serif",
  '--if-font-body': "var(--adm-font-body), 'Inter', system-ui, -apple-system, sans-serif",
  '--if-font-mono': "var(--adm-font-mono), ui-monospace, 'SF Mono', Menlo, monospace",
} as const satisfies Record<`--if-font-${string}`, string>;

export const fontRoleStyle = FONT_ROLES as CSSProperties;
