import type { RulingCall } from '@/lib/ops-desk/dispute-ruling';

interface Provider {
  request(args: { method: string; params?: readonly unknown[] }): Promise<unknown>;
}
export interface JudgeWallet {
  readonly id: string;
  readonly name: string;
  readonly provider: Provider;
}

function watchWallets(onWallet: (wallet: JudgeWallet) => void): () => void {
  const heard = (event: Event) => {
    const { info, provider } = (event as CustomEvent<{ info: { uuid: string; name: string }; provider: Provider }>).detail;
    onWallet({ id: info.uuid, name: info.name, provider });
  };
  window.addEventListener('eip6963:announceProvider', heard);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  return () => window.removeEventListener('eip6963:announceProvider', heard);
}

let found: readonly JudgeWallet[] = [];
export const readJudgeWallets = () => found;
export const onJudgeWallets = (changed: () => void) =>
  watchWallets((wallet) => {
    found = [...found.filter((w) => w.id !== wallet.id), wallet];
    changed();
  });

const RECEIPT_POLL_MS = 1_500;
const RECEIPT_TRIES = 80;

const codeOf = (err: unknown) => (err && typeof err === 'object' && 'code' in err ? (err as { code: unknown }).code : null);

export type SignedRuling = { readonly ok: true; readonly hash: string } | { readonly ok: false; readonly why: string };
const refused = (why: string): SignedRuling => ({ ok: false, why });

export async function signRuling(
  wallet: Provider,
  call: RulingCall,
  wait = (ms: number) => new Promise((done) => setTimeout(done, ms)),
): Promise<SignedRuling> {
  const chain = `0x${call.chainId.toString(16)}`;
  let from: string;
  let hash: string;
  try {
    const accounts = await wallet.request({ method: 'eth_requestAccounts' });
    if (!Array.isArray(accounts) || typeof accounts[0] !== 'string') return refused('The wallet shared no account. Nothing was signed.');
    from = accounts[0];
    if ((await wallet.request({ method: 'eth_chainId' })) !== chain) {
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain }] });
      if ((await wallet.request({ method: 'eth_chainId' })) !== chain)
        return refused(`Switch your wallet to chain ${call.chainId} first. Nothing was signed.`);
    }
  } catch (err) {
    return refused(
      codeOf(err) === 4001
        ? 'You declined in your wallet. Nothing was signed.'
        : `The wallet did not connect on chain ${call.chainId}. Nothing was signed.`,
    );
  }
  const tx = { from, to: call.to, data: call.data, value: '0x0' };
  try {
    await wallet.request({ method: 'eth_call', params: [tx, 'latest'] });
  } catch {
    return refused(
      `The judge contract would refuse this from ${from}: it is not a judge's wallet, or the deal has moved. Nothing was signed.`,
    );
  }
  try {
    const sent = await wallet.request({ method: 'eth_sendTransaction', params: [tx] });
    if (typeof sent !== 'string') return refused('The wallet gave no transaction id. Read the case again before signing once more.');
    hash = sent;
  } catch (err) {
    return refused(
      codeOf(err) === 4001
        ? 'You declined in your wallet. Nothing was signed.'
        : `The wallet did not send it. Check that ${from} can pay the network fee, then read the case again before signing once more.`,
    );
  }
  for (let i = 0; i < RECEIPT_TRIES; i++) {
    const receipt = await wallet.request({ method: 'eth_getTransactionReceipt', params: [hash] }).catch(() => null);
    if (receipt && typeof receipt === 'object') {
      return (receipt as { status?: unknown }).status === '0x1'
        ? { ok: true, hash }
        : refused(`The chain refused transaction ${hash}. Read the case again: the deal may have moved.`);
    }
    await wait(RECEIPT_POLL_MS);
  }
  return refused(`Transaction ${hash} was sent and is not confirmed yet. Read the case again in a moment.`);
}
