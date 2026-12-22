import { ChevronDown } from 'lucide-react';
import { Menu } from '@intafaced/ui/lit';
import { useOnDesk } from '../summit/on-desk';
import { perpsChartCopy } from './chart-copy';
import { RdIcon } from './redesign/icons';
import { drawsContract, type DeskOptions } from './options-state';

export function FootMenuMark() {
  return useOnDesk() ? <ChevronDown size={12} aria-hidden="true" className="icon menu-mark" /> : <RdIcon name="interval" size={12} />;
}

export function ChartOf({ options, container }: { options: DeskOptions; container?: React.RefObject<HTMLElement | null> }) {
  const { t } = perpsChartCopy.useCopy();
  const shown = drawsContract(options) ? 'option' : 'underlying';
  const word = t(shown === 'option' ? 'Chart of option' : 'Chart of underlying');
  return (
    <div className="chart-of" data-testid="perps-chart-of">
      <Menu
        align="end"
        label={
          <>
            {word}
            <FootMenuMark />
          </>
        }
        triggerLabel={t('Chart of menu', { shown: word })}
        testId="perps-chart-of-menu"
        tone="bare"
        className="interval-btn chart-of-btn"
        look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
        container={container}
        note={options.contract === null ? t('Chart of option refused') : undefined}
        items={(['option', 'underlying'] as const).map((id) => ({
          key: id,
          label: t(id === 'option' ? 'Chart of option' : 'Chart of underlying'),
          disabled: id === 'option' && options.contract === null,
          chosen: id === shown,
          testId: `perps-chart-of-${id}`,
          onSelect: () => options.setCharted(id),
        }))}
      />
    </div>
  );
}
