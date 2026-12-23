import { RefusalBox } from '@intafaced/ui/lit/templates';
import type { Refused } from '../../../data';
import { refusalCopy } from './deps';

export function SpacesRefused({ refusal }: { refusal: Refused }) {
  const words = refusalCopy(refusal.code, refusal);
  return (
    <div data-testid="pay-spaces-refused" data-slot="state-block" data-kind="refused">
      <RefusalBox
        refusal={{ variant: 'refused', title: words.title, body: words.body, reference: words.reference, action: words.action }}
      />
    </div>
  );
}
