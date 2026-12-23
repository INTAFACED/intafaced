import { Waiting } from '../../more';
import { MoveIn, MOVE_ASSET, useOwnMoves } from './MoveIn';
import { partnerFreeOf } from './move-route';
import { useSpendingSpaces } from './spending-spaces';
import { tradingAccountCopy } from './trading-account-copy';

export function MoveFromSpending({
  owner,
  venueName,
  amount = null,
  onMoved,
}: {
  owner: string;
  venueName: string;
  amount?: string | null;
  onMoved?: () => void;
}) {
  const { t } = tradingAccountCopy.useCopy();
  const spaces = useSpendingSpaces();
  const moves = useOwnMoves();
  if (!spaces.data && !spaces.failure) return <Waiting label={t('spendingTitle')} />;
  const held = (spaces.data ?? []).find((s) => s.heldAt);
  if (spaces.data && !held) return null;
  return (
    <MoveIn
      owner={owner}
      venue={{ name: venueName }}
      partner={held?.heldAt?.label ?? null}
      spending={partnerFreeOf(spaces.data, MOVE_ASSET)}
      moves={moves}
      start={amount ?? ''}
      onMoved={() => {
        spaces.reload();
        onMoved?.();
      }}
    />
  );
}
