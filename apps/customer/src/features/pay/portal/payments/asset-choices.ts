import { useResource } from '../../../../shared/resource';
import type { PortalApi } from '../api';
import { assetsOf } from '../model';

export const DEFAULT_ASSET = 'USDT';

export function assetChoices(known: readonly string[], current = ''): string[] {
  return [...new Set([DEFAULT_ASSET, ...known, ...(current ? [current] : [])])].sort();
}

export function useAssetChoices(portal: PortalApi | undefined, merchantId: string | undefined, current = ''): string[] {
  const snapshot = useResource(
    (signal) =>
      portal && merchantId
        ? portal.snapshot(merchantId, 'rolling_30d', signal)
        : Promise.resolve({ ok: false as const, reason: 'not_supported' as const, message: '' }),
    `portal:asset-choices:${merchantId ?? 'none'}`,
  );
  return assetChoices(snapshot.resource.status === 'ready' ? assetsOf(snapshot.resource.data) : [], current);
}
