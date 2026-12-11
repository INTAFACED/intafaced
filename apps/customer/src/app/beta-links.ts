import { betaHidden } from './feature-registry';

type Make = (type: unknown, props: Record<string, unknown> | null, ...rest: unknown[]) => unknown;
export interface JsxRuntime {
  jsx?(type: unknown, props: Record<string, unknown> | null, ...rest: unknown[]): unknown;
  jsxs?(type: unknown, props: Record<string, unknown> | null, ...rest: unknown[]): unknown;
  jsxDEV?(type: unknown, props: Record<string, unknown> | null, ...rest: unknown[]): unknown;
  Fragment: unknown;
}

export function appPath(href: unknown): string | undefined {
  if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//')) return undefined;
  return href.split(/[?#]/)[0] || undefined;
}

export function betaDropsLink(href: unknown): boolean {
  return appPath(href) !== undefined && betaHidden(href as string);
}

export function BetaDroppedLink(): null {
  return null;
}

export function betaRuntime<R extends JsxRuntime>(real: R): R {
  const guard = (make: Make | undefined): Make | undefined =>
    make &&
    ((type, props, ...rest) =>
      type === 'a' && betaDropsLink(props?.href) ? make(BetaDroppedLink, props, ...rest) : make(type, props, ...rest));
  return { ...real, jsx: guard(real.jsx), jsxs: guard(real.jsxs), jsxDEV: guard(real.jsxDEV) };
}
