'use client';

/*
 * Structure adapted from shadcn/ui (Base UI flavour) `switch.tsx`.
 * Source: https://github.com/shadcn-ui/ui/blob/30a58d4498f270af1c1e981a7d78a15cf5740841/apps/v4/registry/bases/base/ui/switch.tsx
 * Commit: 30a58d4498f270af1c1e981a7d78a15cf5740841 · Licence: MIT · Copied: 2026-10-13
 * Changed: cn-* placeholder classes replaced with INTAFACED token classes (UI-SPEC 2); the redesign's 32 x 18 track and 12 px
 *   thumb, `line-strong` off and the key fill on, drawn inside a 32 x 24 box so the target stays 24 px tall (WCAG 2.5.8).
 */
import * as React from 'react';
import { Switch as SwitchPrimitive } from '@base-ui/react/switch';
import { cn, focusRing } from './cn.js';

export function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'relative inline-flex h-6 w-8 shrink-0 items-center rounded-pill',
        'before:absolute before:inset-x-0 before:inset-y-0.75 before:rounded-pill before:bg-line-strong',
        'before:transition-colors before:duration-(--if-t-fast) before:ease-if hover:before:bg-line-stronger data-checked:before:bg-lime',
        'data-disabled:cursor-not-allowed data-disabled:opacity-40',
        focusRing,
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="relative ms-0.75 block size-3 rounded-pill bg-fg shadow-none transition-[translate,background-color] duration-(--if-t-fast) ease-if data-checked:translate-x-3.5 data-checked:bg-on-lime rtl:data-checked:-translate-x-3.5"
      />
    </SwitchPrimitive.Root>
  );
}
