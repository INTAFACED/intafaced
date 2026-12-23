import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useHeadTitleAt } from './panel-market';

/** An account's name and the keys beside it: in its panel's head where the head has a place for it (Summit), else as the panel's first row. */
export function HeadTitle({ name, keys }: { name: string; keys?: ReactNode }) {
  const at = useHeadTitleAt();
  const row = (
    <div className="account-head">
      <h2 data-panel-title="">{name}</h2>
      {keys}
    </div>
  );
  return at ? createPortal(row, at) : row;
}
