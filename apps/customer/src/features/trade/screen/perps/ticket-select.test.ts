import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src/features/trade/screen/perps/ticket.css'), 'utf8');

function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} in ticket.css`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
}

function rem(body: string, property: string): number {
  const m = new RegExp(`(?:^|[\\s;{])${property}:\\s*([^;]+);`).exec(body);
  expect(m, `${property} set`).not.toBeNull();
  const terms = [...(m?.[1] ?? '').matchAll(/(-?\d*\.?\d+)rem/g)].map((t) => Number(t[1]));
  expect(terms.length, `${property} in rem`).toBeGreaterThan(0);
  return terms.reduce((a, b) => a + b, 0);
}

describe('the perp ticket select keeps its value clear of the chevron', () => {
  const field = rule(".pd [data-testid='perps-ticket'] .lt-field :is(input:not([type='checkbox'], [type='radio']), select)");
  const mark = rule(".pd [data-testid='perps-ticket'] .lt-field:has(> select)::after");
  const select = rule(".pd [data-testid='perps-ticket'] .lt-field > select");

  it('reserves the chevron, its inset and the field padding at the end', () => {
    const reserved = rem(mark, 'inline-size') + rem(mark, 'margin-inline-end') + rem(field, 'padding-inline');
    expect(rem(select, 'padding-inline-end')).toBeGreaterThanOrEqual(reserved - 1e-9);
  });
});
