import { groups } from '../home-layout/groups';

export function isMerchantArea(path: string): boolean {
  return /^\/pay\/developer(?:[/?#]|$)/.test(path);
}

export function currentHref(path: string): string | undefined {
  let best: string | undefined;
  for (const group of groups)
    for (const [href, , options] of group.items) {
      const prefix = options?.match ?? href;
      if ((path === prefix || path.startsWith(`${prefix}/`)) && (best === undefined || prefix.length > best.length)) best = href;
    }
  return best;
}
