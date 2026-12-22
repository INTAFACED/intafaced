import { useAppProduct } from '@intafaced/ui/product';
import type { ScreenProps } from '../../../../app/screen-types';
import { screens } from '../../../../app/screens';
import { lazyPart } from '../../../../shared/lazy-room';
import { RecordsOpening } from './RecordsFrame';

const PositionsRecords = lazyPart(() => import('../../positions/PositionsRecords'));
const JournalRecords = lazyPart(() => import('../../journal/JournalRecords'));
const RulesRecords = lazyPart(() => import('../../risk/RulesRecords'));
const AccountRecords = lazyPart(() => import('../../account/AccountRecords'));

const Futures = screens['trade/futures'];

export default function RecordsScreen(props: ScreenProps) {
  const desktop = useAppProduct() === 'desktop';
  const pathname = props.path.split(/[?#]/)[0]!.replace(/\/+$/, '');
  const onDesk = <Futures {...props} path="/trade/futures" search={withAccountOpen(props.search)} />;
  if (!desktop) return pathname === '/trade/account' ? onDesk : <Futures {...props} />;
  const off = <Futures {...props} />;
  if (pathname === '/trade/positions') return <PositionsRecords off={off} />;
  if (pathname === '/trade/journal') return <JournalRecords off={off} path={props.path + props.search} />;
  if (pathname === '/trade/risk/rules') return <RulesRecords off={off} />;
  if (pathname === '/trade/account') return <AccountRecords off={onDesk} />;
  return <RecordsOpening room="positions" />;
}

function withAccountOpen(search: string): string {
  const query = new URLSearchParams(search);
  query.set('open', 'account');
  return `?${query.toString()}`;
}
