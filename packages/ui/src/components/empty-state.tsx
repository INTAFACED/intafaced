'use client';

import * as React from 'react';
import { Ban, CloudOff, Inbox } from 'lucide-react';
import { Button } from './button.js';
import { cn } from './cn.js';

export type EmptyStateVariant = 'empty' | 'refused' | 'unavailable';
export type EmptyStateSize = 'inline' | 'panel' | 'page';
export type EmptyStateActionVariant = 'primary' | 'secondary' | 'ghost';

export interface EmptyStateAction {
  label: string;
  onClick?: () => void;
  href?: string;
  variant?: EmptyStateActionVariant;
}

type Shared = Omit<React.ComponentProps<'div'>, 'title'> & {
  title: string;
  code?: string;
  action?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  icon?: React.ReactNode;
  size?: EmptyStateSize;
};

export type EmptyStateProps = Shared &
  (
    | { variant?: 'empty'; reason?: string }
    | { variant: 'refused' | 'unavailable'; reason: string }
  );

const defaultIcon: Record<EmptyStateVariant, React.ComponentType<{ size?: number }>> = {
  empty: Inbox,
  refused: Ban,
  unavailable: CloudOff,
};

const iconTone: Record<EmptyStateVariant, string> = {
  empty: 'text-fg-3',
  refused: 'text-warn',
  unavailable: 'text-fg-3',
};

const iconSize: Record<EmptyStateSize, number> = { inline: 16, panel: 20, page: 24 };

const sizeClass: Record<EmptyStateSize, string> = {
  inline: 'flex-row flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 text-left',
  panel: 'flex-col items-center justify-center gap-1 px-4 py-8 text-center',
  page: 'mx-auto min-h-80 max-w-md flex-col items-center justify-center gap-2 px-4 py-24 text-center',
};

function resolveActionVariant(
  state: EmptyStateVariant,
  requested: EmptyStateActionVariant | undefined,
  fallback: EmptyStateActionVariant,
): EmptyStateActionVariant {
  const v = requested ?? fallback;
  return v === 'primary' && state !== 'empty' ? 'secondary' : v;
}

function ActionButton({ action, variant, size }: { action: EmptyStateAction; variant: EmptyStateActionVariant; size: 32 | 40 }) {
  if (action.href) {
    return (
      <Button variant={variant} size={size} nativeButton={false} render={<a href={action.href} />}>
        {action.label}
      </Button>
    );
  }
  return (
    <Button variant={variant} size={size} onClick={action.onClick}>
      {action.label}
    </Button>
  );
}

export function EmptyState(props: EmptyStateProps) {
  const { variant = 'empty', size = 'panel', title, reason, code, action, secondaryAction, icon, className, ...rest } = props;
  const state: EmptyStateVariant = variant;
  const inline = size === 'inline';
  const Icon = defaultIcon[state];
  const buttonSize = inline ? 32 : 40;
  const hasReason = typeof reason === 'string' && reason.trim() !== '';
  const hasActions = Boolean(action || secondaryAction);

  return (
    <div
      data-slot="empty-state"
      data-variant={state}
      data-size={size}
      role={state === 'empty' ? undefined : 'status'}
      className={cn('flex', sizeClass[size], className)}
      {...rest}
    >
      <span data-slot="empty-state-icon" aria-hidden="true" className={cn('flex shrink-0', iconTone[state], size === 'page' && 'mb-1')}>
        {icon ?? <Icon size={iconSize[size]} />}
      </span>
      <div className={cn('flex min-w-0 flex-col gap-1', inline ? 'flex-1 basis-48' : 'items-center')}>
        <p data-slot="empty-state-title" className={cn('m-0 font-medium text-fg', inline ? 'text-base' : 'text-md')}>
          {title}
        </p>
        {hasReason ? (
          <p data-slot="empty-state-reason" className={cn('m-0 text-fg-2', inline ? 'text-sm' : 'text-base')}>
            {reason}
          </p>
        ) : null}
        {code ? (
          <p data-slot="empty-state-code" className="m-0 text-2xs text-fg-2">
            {code}
          </p>
        ) : null}
      </div>
      {hasActions ? (
        <div
          data-slot="empty-state-actions"
          className={cn('flex flex-wrap items-center gap-2', inline ? 'ml-auto' : 'mt-3 justify-center')}
        >
          {action ? (
            <ActionButton action={action} variant={resolveActionVariant(state, action.variant, 'primary')} size={buttonSize} />
          ) : null}
          {secondaryAction ? (
            <ActionButton
              action={secondaryAction}
              variant={resolveActionVariant(state, secondaryAction.variant, 'ghost')}
              size={buttonSize}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
