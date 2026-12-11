// "How an order works": the three steps of a P2P order as the product runs them (svc-p2p's held quote, the buyer's
// paid mark after which only a dispute undoes the order, and the seller's release from escrow).
import { Icon, Panel, Row, Rows } from '@intafaced/ui/app';
import { p2pDepth } from '../personal/p2p-depth-copy';

export function HowOrders() {
  const { t } = p2pDepth.useCopy();
  const steps = [
    ['arrow', t('howPickTitle'), t('howPickBody')],
    ['pay', t('howPayTitle'), t('howPayBody')],
    ['lock', t('howReleaseTitle'), t('howReleaseBody')],
  ] as const;
  return (
    <Panel title={t('howTitle')}>
      <Rows>
        {steps.map(([icon, name, sub]) => (
          <li key={name}>
            <Row lead={<Icon name={icon} small />} name={name} sub={sub} />
          </li>
        ))}
      </Rows>
    </Panel>
  );
}
