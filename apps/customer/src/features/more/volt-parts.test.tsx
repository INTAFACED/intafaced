import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store; read the stored preferences once.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { FailureNote, KitRead } from './volt-parts';
import { formatBpsPercent } from './catalogue-parts';
import type { ApiResult } from '../../shared/api';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
const refusal = (over: Partial<Refusal>): Refusal => ({ ok: false, reason: 'error', message: 'No earn rates are configured', ...over });
const noop = () => undefined;

describe('the More rooms’ kit parts', () => {
  it('never calls a write whose outcome is unknown refused', () => {
    const html = renderToStaticMarkup(
      <FailureNote
        result={refusal({ reason: 'uncertain', message: 'trade.matching_unavailable', code: 'trade.matching_unavailable' })}
        retry={noop}
      />,
    );
    expect(html).toContain('Outcome not confirmed');
    expect(html).toContain('role="alert"');
    expect(html).not.toMatch(/refused|trade\.matching|Try again/i);
  });
  it('answers a read with waiting, its failure, empty or the data', () => {
    const child = (data: string[]) => <b>{data.join()}</b>;
    expect(
      renderToStaticMarkup(
        <KitRead resource={{ status: 'loading' }} retry={noop}>
          {child}
        </KitRead>,
      ),
    ).toContain('Loading');
    expect(
      renderToStaticMarkup(
        <KitRead resource={{ status: 'failed', failure: refusal({ reason: 'unreachable', message: 'Down' }) }} retry={noop}>
          {child}
        </KitRead>,
      ),
    ).toContain('Try again');
    expect(
      renderToStaticMarkup(
        <KitRead resource={{ status: 'ready', data: [] }} retry={noop} empty="Nothing here">
          {child}
        </KitRead>,
      ),
    ).toContain('Nothing here');
    expect(
      renderToStaticMarkup(
        <KitRead resource={{ status: 'ready', data: ['a'] }} retry={noop}>
          {child}
        </KitRead>,
      ),
    ).toBe('<b>a</b>');
  });
  it('formats basis points as an exact percentage without float error', () => {
    expect(formatBpsPercent(0)).toBe('0');
    expect(formatBpsPercent(10)).toBe('0.1');
    expect(formatBpsPercent(25)).toBe('0.25');
    expect(formatBpsPercent(100)).toBe('1');
    expect(formatBpsPercent(150)).toBe('1.5');
    expect(formatBpsPercent(-25)).toBe('-0.25');
  });
});
