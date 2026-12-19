import { Tabs } from '@intafaced/ui/lit/templates';
import { spotMenuHref, markMenuSpotNavigation } from '../../../app/navigation';
import { useEventListener } from '../../../shared/outside';

const ROOMS = [
  { label: 'Spot', href: spotMenuHref, match: ['/trade/spot'] },
  { label: 'Margin', href: '/trade/margin' },
  { label: 'Futures', href: '/trade/futures' },
  { label: 'Options', href: '/trade/options' },
  { label: 'Copy', href: '/trade/copy' },
  { label: 'Bots', href: '/trade/bots' },
  { label: 'Convert', href: '/trade/convert' },
  { label: 'Execution', href: '/execution', match: ['/execution'] },
  { label: 'Quote desk', href: '/otc', match: ['/otc'] },
] as const;

export function TradeSubNav() {
  useEventListener<MouseEvent>(
    typeof document === 'undefined' ? null : document,
    'click',
    (event) => {
      if (spotMenuHref === '/trade/spot') return;
      if (event.target instanceof Element && event.target.closest(`[data-region="section-tabs"] a[href="${spotMenuHref}"]`))
        markMenuSpotNavigation();
    },
    true,
  );
  return <Tabs label="Trading rooms" items={ROOMS} />;
}
