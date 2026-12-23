import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useHeadTitleAt } from './panel-market';

/** An account's name and its keys: in its panel's head where the head has a place for it (Summit), else as the panel's first row. */
export function HeadTitle({ name, keys, keysBelow = false }: { name: string; keys?: ReactNode; keysBelow?: boolean }) {
  const at = useHeadTitleAt();
  const row = (inRow: ReactNode) => (
    <div className="account-head">
      <h2 data-panel-title="">{name}</h2>
      {inRow}
    </div>
  );
  if (!at) return row(keys);
  // Two keys and a name are wider than a laptop's head, so those keys keep their own row under it.
  return (
    <>
      {createPortal(row(keysBelow ? null : keys), at)}
      {keysBelow ? <div className="account-head">{keys}</div> : null}
    </>
  );
}
