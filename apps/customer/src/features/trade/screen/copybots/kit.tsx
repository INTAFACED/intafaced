import { type ReactNode } from 'react';
import { KeyValue as LitKeyValue } from '@intafaced/ui/lit/templates';

const UNKNOWN = '—';

export interface KeyValueItem {
  label: string;
  value: ReactNode | null;
  hint?: string;
  mono?: boolean;
}

export function KeyValue({ items, label }: { items: readonly KeyValueItem[]; label?: string }) {
  return (
    <LitKeyValue
      label={label}
      rows={items.map((item) => ({ label: item.label, value: item.value ?? UNKNOWN, note: item.hint, ltr: item.mono }))}
    />
  );
}

export interface EmptyAction {
  label: string;
  onClick?: () => void;
  href?: string;
}

export interface TableColumn<Row> {
  id: string;
  header: string;
  value?: (row: Row) => string | null;
  cell?: (row: Row) => ReactNode;
  numeric?: boolean;
  align?: 'start' | 'end';
  ltr?: boolean;
}
