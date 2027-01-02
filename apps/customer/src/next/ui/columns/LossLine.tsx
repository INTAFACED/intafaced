import type { Side } from '../../plug.ts';

/** One fill on the new order, even when the person already holds some of this market. */
export function LossLine({
  side,
  size,
  coin,
  at,
  cost,
  before = false,
  edit,
}: {
  side: Side;
  size: string;
  coin: string;
  at: string;
  cost: string;
  /** Nobody knows their fees yet, so the loss is without them. */ before?: boolean;
  /** Missing: there is nothing to change here, as in a review. */ edit?: () => void;
}) {
  const buy = side === 'long';
  return (
    <>
      {buy ? 'Buys' : 'Sells'} {size} {coin}. If {coin} {buy ? 'falls' : 'rises'} to{' '}
      {/* the comma stays with its price at the end of a line */}
      <span style={{ whiteSpace: 'nowrap' }}>
        {edit ? (
          <button type="button" className="lossPrice" aria-label={'Change stop at ' + at} onClick={edit}>
            {at}
          </button>
        ) : (
          at
        )}
        ,
      </span>{' '}
      {buy ? 'it sells' : 'it buys back'} for a loss of about {cost.replace(/\.00$/, '')}, {before ? 'before fees' : 'fees included'}.
    </>
  );
}
