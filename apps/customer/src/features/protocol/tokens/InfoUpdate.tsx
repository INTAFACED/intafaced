import { useMemo, useRef, useState } from 'react';
import type { ProtocolListingChallenge, ProtocolListingProof } from '@intafaced/contracts/protocol-listing';
import { PROTOCOL_LISTING_OWNERSHIP_CHALLENGE, PROTOCOL_LISTING_VERIFY_OWNERSHIP } from '@intafaced/contracts/protocol-procedures';
import type { ApiResult } from '../../../shared/api';
import { Button } from '@intafaced/ui/lit';
import { Dialog, Failure, Loading } from '../volt/parts';
import { useApi } from '../../session';
import { createProtocolApi, type RepresentationStatus } from '../api';
import { RepresentationPanel, type RepresentationEnd } from '../wallet/RepresentationPanel';
import { useWallet } from '../wallet/WalletProvider';
import type { TokensTranslate } from './copy';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type State =
  | { step: 'loading' }
  | { step: 'refused'; failure: Refusal }
  | { step: 'challenge'; challenge: ProtocolListingChallenge; problem?: string }
  | { step: 'representation'; challenge: ProtocolListingChallenge; address: string; status: RepresentationStatus }
  | { step: 'checking'; challenge: ProtocolListingChallenge }
  | { step: 'proven'; proof: ProtocolListingProof };

export function InfoUpdate({ token, t }: { token: string; t: TokensTranslate }) {
  const api = useApi();
  const wallet = useWallet();
  const protocol = useMemo(() => createProtocolApi(api), [api]);
  const [state, setState] = useState<State | null>(null);
  const listing = useMemo(
    () => ({
      challenge: () => api.call(PROTOCOL_LISTING_OWNERSHIP_CHALLENGE, { token }),
      verify: (nonce: string, signature: string) => api.call(PROTOCOL_LISTING_VERIFY_OWNERSHIP, { nonce, signature }),
    }),
    [api, token],
  );

  const flow = useRef(0);
  const set = (id: number, next: State) => {
    if (flow.current === id) setState(next);
  };

  async function open() {
    const id = ++flow.current;
    setState({ step: 'loading' });
    const result = await listing.challenge();
    set(id, result.ok ? { step: 'challenge', challenge: result.data } : { step: 'refused', failure: result });
  }

  function close() {
    flow.current += 1;
    setState(null);
  }

  async function sign(challenge: ProtocolListingChallenge) {
    if (!wallet.address) return;
    const id = flow.current;
    set(id, { step: 'checking', challenge });
    const representation = await protocol.representationStatus(wallet.address);
    if (!representation.ok) return set(id, { step: 'refused', failure: representation });
    if (!representation.data.accepted)
      return set(id, { step: 'representation', challenge, address: wallet.address, status: representation.data });
    if (flow.current !== id) return;
    const signed = await wallet.sign({ kind: 'message', message: challenge.message });
    if (signed.status !== 'signed')
      return set(id, {
        step: 'challenge',
        challenge,
        problem: signed.status === 'rejected' ? t('updateRejected') : signed.status === 'failed' ? signed.message : undefined,
      });
    if (flow.current !== id) return;
    const result = await listing.verify(challenge.nonce, signed.signature);
    set(id, result.ok ? { step: 'proven', proof: result.data } : { step: 'refused', failure: result });
  }

  return (
    <>
      <Button tone="secondary" onClick={() => void open()}>
        {t('updateRequest')}
      </Button>
      {state && (
        <Dialog title={t('updateRequest')} onClose={close}>
          {state.step === 'loading' && <Loading label={t('updateRequest')} />}
          {state.step === 'refused' && <Failure result={state.failure} />}
          {(state.step === 'challenge' || state.step === 'checking') && (
            <>
              <p>{t('updateSignIntro')}</p>
              <pre className="lt-code" data-testid="token-update-challenge">
                {state.challenge.message}
              </pre>
              {state.step === 'challenge' && state.problem && <p role="alert">{state.problem}</p>}
              {wallet.address ? (
                <Button tone="primary" disabled={state.step === 'checking'} onClick={() => void sign(state.challenge)}>
                  {t('updateSign')}
                </Button>
              ) : (
                <p>
                  {t('updateConnect')} <a href="/wallet">{t('updateOpenWallet')}</a>
                </p>
              )}
            </>
          )}
          {state.step === 'representation' && (
            <RepresentationPanel
              address={state.address}
              status={state.status}
              api={protocol}
              onEnd={(end: RepresentationEnd) => {
                if (end.kind === 'accepted') {
                  void sign(state.challenge);
                } else
                  setState({
                    step: 'challenge',
                    challenge: state.challenge,
                    problem: end.kind === 'rejected' ? t('updateRejected') : end.kind === 'failed' ? end.message : t('updateRegion'),
                  });
              }}
            />
          )}
          {state.step === 'proven' && (
            <div role="status">
              <p>{t('updateProven', { signer: state.proof.signer, block: state.proof.blockNumber })}</p>
              <p className="lt-hint" data-blocker="owner.decision">
                {t('updateFormBlocked')}
              </p>
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
