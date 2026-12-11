declare const onChart: unique symbol;

export type ChartValue = number & { readonly [onChart]: true };

export function chartValue(value: string): ChartValue {
  return Number(value) as ChartValue;
}
