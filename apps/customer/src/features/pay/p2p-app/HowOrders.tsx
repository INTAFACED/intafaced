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
      <div className="app-p2p-how">
        <Rows>
          {steps.map(([icon, name, sub]) => (
            <li key={name}>
              <Row lead={<Icon name={icon} small />} name={name} sub={sub} />
            </li>
          ))}
        </Rows>
      </div>
    </Panel>
  );
}
