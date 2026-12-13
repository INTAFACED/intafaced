import { Tabs } from '@intafaced/ui/lit/templates';
import { defaultDeskPair, markMenuSpotNavigation } from '../../../app/navigation';
import { useEventListener } from '../../../shared/outside';

const SPOT_HREF = `/trade/spot/${defaultDeskPair}`;

const ROOMS = [
  { label: 'Spot', href: SPOT_HREF, match: ['/trade/spot'] },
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
      if (event.target instanceof Element && event.target.closest(`[data-region="section-tabs"] a[href="${SPOT_HREF}"]`))
        markMenuSpotNavigation();
    },
    true,
  );
  return <Tabs label="Trading rooms" items={ROOMS} />;
}
