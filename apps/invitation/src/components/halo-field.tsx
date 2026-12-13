'use client';

import type { ComponentProps } from 'react';

import { cn } from '../lib/utils';
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from './field';

export type HaloFieldProps = ComponentProps<typeof Field>;

export function HaloField({ className, ...props }: HaloFieldProps) {
  return <Field className={cn('group/halo-field w-full max-w-full gap-2', className)} data-slot="halo-field" {...props} />;
}

export const HaloFieldContent = FieldContent;
export const HaloFieldDescription = FieldDescription;
export const HaloFieldError = FieldError;
export const HaloFieldLabel = FieldLabel;
