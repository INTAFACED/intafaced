import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { TextField } from '@intafaced/ui/lit/templates';
import { navigate } from '../../../app/location';
import { offerCopy } from '../p2p-offer-copy';
import { PostingLine } from '../p2p-board/Offers';
import { p2pDepth } from '../personal/p2p-depth-copy';
import { id } from '../schemas';
import { PaySection } from '../volt/parts';

export function Moves() {
  const { t } = p2pDepth.useCopy();
  const words = offerCopy.useCopy();
  const [reference, setReference] = useState('');
  const [invalid, setInvalid] = useState(false);
  return (
    <PaySection title={words.t('known')}>
      <form
        className="lt-stack"
        onSubmit={(event) => {
          event.preventDefault();
          const offerId = reference.trim();
          const valid = id.safeParse(offerId).success;
          setInvalid(!valid);
          if (valid) navigate(`/p2p?offerId=${encodeURIComponent(offerId.toLowerCase())}`);
        }}
      >
        <TextField
          label={words.t('knownId')}
          value={reference}
          onChange={setReference}
          maxLength={36}
          aria-invalid={invalid}
          hint={invalid ? <span className="lt-refusal">{words.t('invalidId')}</span> : undefined}
        />
        <Button type="submit" tone="secondary">
          {words.t('inspect')}
        </Button>
      </form>
      <ul data-testid="p2p-moves">
        <li>
          <PostingLine className="lt-link" />
        </li>
        <li>
          <a className="lt-link" href="/wallet/venue">
            {t('offersNoneDeposit')}
          </a>
        </li>
        <li>
          <a className="lt-link" href="/trade/convert">
            {t('offersNoneConvert')}
          </a>
        </li>
      </ul>
    </PaySection>
  );
}
