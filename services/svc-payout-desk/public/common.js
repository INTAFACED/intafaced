/** Builds an element. Text always goes in as text, so nothing anybody typed can become markup. */
export function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name in node && name !== 'list') node[name] = value;
    else node.setAttribute(name, value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}
export const $ = (id) => document.getElementById(id);
export const show = (id, ...children) =>
  $(id).replaceChildren(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));

export class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export async function api(method, path, body, headers = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new ApiError('offline', 'Our server did not answer. Reload this page to see what happened.');
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) {
    const { code = 'unknown', message = `The server answered ${response.status}.` } = answer.error ?? {};
    // For a program the server names the field first, like "settings.secondApprover: ".
    throw new ApiError(code, code.endsWith('.input_invalid') ? message.replace(/^[\w.[\]]+: /, '') : message);
  }
  return answer;
}

/** A small per-browser memory. It may be missing or full; the pages work without it. */
export const memory = {
  get(store, key) {
    try {
      return JSON.parse(store.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  },
  set(store, key, value) {
    try {
      store.setItem(key, JSON.stringify(value));
    } catch {
      /* the page works without it */
    }
  },
};

export const wallet = {
  get provider() {
    // In practice the page brings a wallet of its own, also for whoever has one.
    if (window.practice) return window.practice.provider;
    if (!window.ethereum)
      throw new ApiError('no_wallet', 'No wallet found in this browser. Install one, for example MetaMask, and reload this page.');
    return window.ethereum;
  },
  async connect() {
    const [address] = await this.provider.request({ method: 'eth_requestAccounts' });
    if (!address) throw new ApiError('no_wallet', 'The wallet gave no address.');
    return address;
  },
  /** Brings the wallet to the test network, adding it when the wallet does not know it. */
  async useNetwork(network) {
    const id = `0x${network.chainId.toString(16)}`;
    if ((await this.provider.request({ method: 'eth_chainId' })).toLowerCase() === id) return;
    try {
      await this.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: id }] });
    } catch (err) {
      if (err?.code !== 4902) throw err;
      await this.provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: id,
            chainName: `${network.name} (test network)`,
            rpcUrls: [network.rpcUrl],
            nativeCurrency: { name: 'Test Ether', symbol: 'ETH', decimals: 18 },
            blockExplorerUrls: [network.explorerUrl],
          },
        ],
      });
    }
  },
  signTyped(address, data) {
    return this.provider.request({ method: 'eth_signTypedData_v4', params: [address, JSON.stringify(data)] });
  },
  signText(address, text) {
    const bytes = new TextEncoder().encode(text);
    const hex = `0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    return this.provider.request({ method: 'personal_sign', params: [hex, address] });
  },
  send(from, to, data) {
    return this.provider.request({ method: 'eth_sendTransaction', params: [{ from, to, data, value: '0x0' }] });
  },
};

/**
 * The list as it stands, to be corrected. Put in again unchanged it is the same list, with the same warnings, and on the same lines when it
 * came from a file. The amounts come last, so nothing stands behind one.
 */
export function csvOf(p) {
  const cell = (text) => (/[",;\t\r\n]/.test(text ?? '') ? `"${text.replace(/"/g, '""')}"` : (text ?? ''));
  const about = new Map(p.problems.filter((x) => x.code.startsWith('amount_')).map((x) => [x.line, x.level]));
  const amount = (l) => {
    // What could not be read stays as it was written.
    if (about.get(l.line) === 'error') return l.amount;
    const [whole, part = ''] = l.amount.split('.');
    // A program wrote it with three decimals, and it is still not known what was meant. So it is not made certain here: 1.250 is refused.
    if (about.get(l.line) === 'warning') return `${whole}.${part}${'0'.repeat(Math.max(0, 3 - part.length))}`;
    return part.length === 3 ? `${l.amount}0` : l.amount;
  };
  const rows = ['name,address,reference,amount'];
  for (const l of p.lines) {
    while (rows.length < l.line - 1) rows.push('');
    rows.push([l.name, l.address, l.reference, amount(l)].map(cell).join(','));
  }
  return rows.join('\n');
}

/** How long until nothing can change a payout any more. In practice our own network is quicker. */
export const untilFinal = (practice) => (practice ? 'a minute' : '15 minutes');
export const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const money = (amount) => `${amount} USDC`;
/** Whether one decimal string is less than another, without turning them into numbers. Neither is ever below zero here. */
export function isLess(one, other) {
  const [a, b] = [one, other].map((text) => text.split('.'));
  const [partA, partB] = [a[1] ?? '', b[1] ?? ''];
  // Both are counted in the smallest digit that either of them has.
  const digits = Math.max(partA.length, partB.length);
  const counted = (whole, part) => BigInt(whole + part) * 10n ** BigInt(digits - part.length);
  return counted(a[0], partA) < counted(b[0], partB);
}
/** A table heading. Those above numbers stand on the right, like the numbers. */
export const heading = (text) => h('th', { className: ['USDC', 'Total', 'People'].includes(text) ? 'number' : '' }, text);
export const short = (text) => `${text.slice(0, 8)}…${text.slice(-6)}`;
export const txLink = (transaction) =>
  transaction && h('a', { href: transaction.url, target: '_blank', rel: 'noreferrer', className: 'mono' }, short(transaction.hash));

/** Runs what a button does, and says plainly when it fails. */
export function action(label, work, props = {}) {
  const button = h('button', { type: 'button', ...props }, label);
  button.addEventListener('click', async () => {
    button.disabled = true;
    show('problem');
    try {
      await work();
    } catch (err) {
      const text = err?.code === 4001 ? 'You said no in your wallet. Nothing was sent.' : (err?.message ?? String(err));
      show('problem', h('p', { className: 'problem', role: 'alert' }, text));
    } finally {
      button.disabled = false;
    }
  });
  return button;
}
