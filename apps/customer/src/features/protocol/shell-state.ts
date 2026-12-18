import { WALLET_SECTIONS, isWeb3Path } from './routes';

export type ShellName = 'exchange' | 'web3';
const keys: Record<ShellName, string> = { exchange: 'if.shell.exchange', web3: 'if.shell.web3' };
const SHELL_DEFAULT: Record<ShellName, string> = { exchange: '/', web3: '/dex' };

const EXCHANGE_WALLET_PATHS: ReadonlySet<string> = new Set([
  WALLET_SECTIONS.overview,
  WALLET_SECTIONS.venue,
  WALLET_SECTIONS.embedded,
  WALLET_SECTIONS.send,
]);

export function inExchangeFrame(path: string): boolean {
  return EXCHANGE_WALLET_PATHS.has(path);
}

function shellOf(path: string): ShellName {
  return isWeb3Path(path) && !inExchangeFrame(path) ? 'web3' : 'exchange';
}

export function rememberShellRoute(path: string, store: Pick<Storage, 'setItem'> | undefined = safeStore()): void {
  try {
    store?.setItem(keys[shellOf(path)], path);
  } catch {}
}

export function lastShellRoute(shell: ShellName, store: Pick<Storage, 'getItem'> | undefined = safeStore()): string {
  try {
    const stored = store?.getItem(keys[shell]);
    if (stored && stored.startsWith('/') && !stored.startsWith('//') && shellOf(stored) === shell) return stored;
  } catch {
    /* fall through to the default */
  }
  return SHELL_DEFAULT[shell];
}

function safeStore(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
