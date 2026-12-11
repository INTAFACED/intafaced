import { useMemo, useState, type ReactNode } from 'react';
import { Icon, TextField } from '@intafaced/ui/app';
import { CoinMark, ListRow, SheetDialog } from '../sheet-parts';

export interface PickerItem {
  asset: string;
  name: string | null;
  note?: ReactNode;
  detail?: ReactNode;
  disabled?: boolean;
}

/** The Trade sheet's From, To and coin pickers: a sheet over the page with a search and one row per asset. */
export function AssetPicker({
  open,
  onOpenChange,
  title,
  searchLabel,
  noMatch,
  items,
  selected,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  searchLabel: string;
  noMatch: (query: string) => string;
  items: readonly PickerItem[];
  selected: string | null;
  onPick: (asset: string) => void;
}) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? items.filter((item) => item.asset.toLowerCase().includes(needle) || (item.name ?? '').toLowerCase().includes(needle))
      : items;
  }, [items, query]);
  if (!open) return null;
  return (
    <SheetDialog title={title} onClose={() => onOpenChange(false)}>
      <div className="app-tradesheet__search">
        <TextField
          label={searchLabel}
          name={searchLabel}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={searchLabel}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <div className="app-box">
        <ul data-testid="picker__list" className="app-rows">
          {shown.map((item) => {
            const chosen = item.asset === selected;
            return (
              <ListRow
                key={item.asset}
                testId="picker__row"
                marks={{ 'data-chosen': chosen ? 'true' : undefined }}
                lead={<CoinMark asset={item.asset} />}
                name={<span data-testid="picker__ticker">{item.asset}</span>}
                sub={
                  item.name || item.note ? (
                    <>
                      {item.name}
                      {item.name && item.note ? ' · ' : null}
                      {item.note}
                    </>
                  ) : undefined
                }
                value={item.detail}
                trailing={
                  chosen ? (
                    <span className="app-row__chev">
                      <Icon name="check" small />
                    </span>
                  ) : undefined
                }
                onPress={
                  item.disabled
                    ? undefined
                    : () => {
                        onPick(item.asset);
                        onOpenChange(false);
                      }
                }
              />
            );
          })}
        </ul>
        {shown.length === 0 ? (
          <p data-testid="picker__none" className="app-pline">
            {noMatch(query.trim())}
          </p>
        ) : null}
      </div>
    </SheetDialog>
  );
}
