import { useId, useState } from 'react';
import { Select } from '@intafaced/ui/lit';
import { Field } from '../../shared/ui';
import { depositCopy } from './deposit-copy';

/** Case-blind match on the asset id, in the order given. An empty query keeps everything. */
function filterAssets(assets: readonly string[], query: string): string[] {
  const needle = query.trim().toLowerCase();
  return needle ? assets.filter((id) => id.toLowerCase().includes(needle)) : [...assets];
}

/**
 * The asset chooser: a search box over the list and the list itself. The chosen asset stays in the list while the search narrows it,
 * so the field never shows one coin while the page holds another.
 */
export function DepositAssetPicker({
  assets,
  asset,
  onAsset,
}: {
  assets: readonly string[];
  asset: string;
  onAsset: (id: string) => void;
}) {
  const { t } = depositCopy.useCopy();
  const assetHint = useId();
  const [query, setQuery] = useState('');
  const matches = filterAssets(assets, query);
  const shown = asset && !matches.includes(asset) && assets.includes(asset) ? [asset, ...matches] : matches;
  return (
    <>
      <Field
        label={t('assetSearch')}
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        disabled={assets.length === 0}
        autoComplete="off"
        hint={
          <span role="status">
            {assets.length === 0
              ? t('noAssets')
              : query.trim() && matches.length === 0
                ? t('assetSearchNone', { query: query.trim() })
                : t('assetSearchCount', { shown: matches.length, total: assets.length })}
          </span>
        }
      />
      <Select
        label={t('asset')}
        value={asset}
        onChange={onAsset}
        disabled={assets.length === 0}
        options={assets.length === 0 ? [{ value: '', label: '—' }] : shown}
        aria-describedby={assetHint}
        hint={<span id={assetHint}>{assets.length === 0 ? t('noAssets') : t('assetHint')}</span>}
      />
    </>
  );
}
