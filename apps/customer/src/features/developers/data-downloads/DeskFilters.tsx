import { ChipGroup, Key, SearchBox } from '@intafaced/ui/app';

export function DeskFilters<K extends string>({
  kinds,
  kind,
  onKind,
  kindLabel,
  query,
  onQuery,
  searchLabel,
  clearLabel,
}: {
  kinds: readonly { id: K; label: string }[];
  kind: K;
  onKind: (kind: K) => void;
  kindLabel: string;
  query: string;
  onQuery: (query: string) => void;
  searchLabel: string;
  clearLabel: string;
}) {
  return (
    <div className="dev-filters" data-testid="history-filters">
      <ChipGroup label={kindLabel} options={kinds} chosen={kind} onChoose={onKind} />
      <SearchBox label={searchLabel} value={query} onChange={onQuery} />
      {query.trim() !== '' ? (
        <Key variant="grey" onPress={() => onQuery('')}>
          {clearLabel}
        </Key>
      ) : null}
    </div>
  );
}
