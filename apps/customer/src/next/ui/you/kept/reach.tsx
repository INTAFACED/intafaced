/** How far a warning about their protected money gets, and the question whether this device may show it with the app closed. */
import type { JSX } from 'react';
import { REACHES, type Reach } from '../../../base/protected-said.ts';
import type { Account } from '../../../plug/protected.ts';
import { TellInside } from '../../alerts/later.ts';
import { canOf, hearsElsewhere } from '../../alerts/offer.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';

/** `account` null: before there is one, and setting it up shows its key to our service. */
function useReach(account: Account | null): Reach {
  const told = useKnown(usePlug().person?.telling) ?? null,
    can = canOf(told, 'protected'),
    elsewhere = hearsElsewhere(told);
  if (can === 'unread') return 'unread';
  if (can === 'here' || elsewhere) return account && !account.proven ? 'unproven' : can === 'here' ? 'here' : 'elsewhere';
  return can === 'cant' || can === 'never' ? 'cant' : 'off';
}
export const Reaches = ({ account }: { account: Account | null }): JSX.Element => <>{REACHES[useReach(account)]}</>;

/** Asked once it is there, so that nobody is led away from setting it up. Only for an account whose owner our service would tell. */
export function TellOfIt({ account }: { account: Account }): JSX.Element | null {
  const plug = usePlug();
  return account.proven ? <TellInside plug={plug} moment="protected" /> : null;
}
