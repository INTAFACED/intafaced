import { Icon, Panel, Row, Rows } from '@intafaced/ui/app';
import type { PersonalPayApi } from '../pay-api';
import { useEscrowNames } from '../p2p-board/parts';
import { p2pDepth } from '../personal/p2p-depth-copy';

const COIN = 'USDC';

export function HowOrders({ pay }: { pay: PersonalPayApi }) {
  const { t } = p2pDepth.useCopy();
  const escrow = useEscrowNames(pay, [COIN])(COIN);
  const steps = [
    ['swap', t('howPickTitle'), t('howPickBody')],
    ['pay', t('howPayTitle'), t('howPayBody')],
    ['shield', t('howReleaseTitle'), t('howReleaseBody')],
  ] as const;
  return (
    <Panel title={t('howTitle')} action={<span className="app-label app-t2">{escrow}</span>}>
      <Rows>
        {steps.map(([icon, name, sub], index) => (
          <li key={name}>
            <Row lead={<Icon name={icon} small />} name={`${index + 1}. ${name}`} sub={sub} />
          </li>
        ))}
      </Rows>
    </Panel>
  );
}
