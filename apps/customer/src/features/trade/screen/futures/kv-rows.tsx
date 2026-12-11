import { asOfIso, formatAsOf } from '@intafaced/ui/lit';
import type { KeyValueRow } from '@intafaced/ui/lit/templates';
import { UNKNOWN } from '../../../../data/format';

type AsOf = Parameters<typeof asOfIso>[0];

export interface KvItem {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
  hint?: string;
  key?: string;
  asOf?: AsOf;
}

export function kvRows(
  items: readonly KvItem[],
  unknownLabel = 'unknown',
  { asOfLabel = 'as of', timeZone, now }: { asOfLabel?: string; timeZone?: string; now?: number } = {},
): KeyValueRow[] {
  return items.map(({ label, value, mono, asOf, hint }) => {
    const iso = asOfIso(asOf);
    const shown = iso ? formatAsOf(asOf, { timeZone, now }) : null;
    return {
      label,
      ltr: mono || undefined,
      note: hint,
      value: (
        <>
          {value == null ? (
            <>
              <span aria-hidden="true">{UNKNOWN}</span>
              <span className="lt-sr">{unknownLabel}</span>
            </>
          ) : (
            value
          )}
          {iso && shown ? (
            <span className="lt-kv-note">
              {' '}
              {asOfLabel} <time dateTime={iso}>{shown}</time>
            </span>
          ) : null}
        </>
      ),
    };
  });
}
