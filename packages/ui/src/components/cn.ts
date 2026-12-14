import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['hero', 'hero-pro'],
      radius: ['pill', '2xs'],
      shadow: ['menu'],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export const focusRing =
  'outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

export const popupSurface = 'bg-panel text-fg font-[inherit] text-base border border-line-popup shadow-menu antialiased';

export const popupMotion =
  'origin-(--transform-origin) transition-[opacity,scale] duration-(--if-t-menu) ease-if data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0';

export const itemRow =
  'relative flex min-h-10 w-full cursor-default select-none items-center gap-2 rounded-sm px-3 text-base outline-none data-highlighted:bg-hover data-disabled:pointer-events-none data-disabled:opacity-40';

export const controlRadius = 'rounded-[calc(var(--if-r-xs)+var(--if-r-2xs))]';

export const fieldBox = cn(
  controlRadius,
  'border border-transparent bg-field transition-[background-color,border-color] duration-(--if-t-fast) ease-if',
  'has-[input:focus]:border-line-stronger',
);

export const dialogMotion = 'transition-opacity duration-(--if-t-fast) ease-if data-starting-style:opacity-0 data-ending-style:opacity-0';
