/**
 * What lies at an ordinary wallet after MetaMask's own "smart account activation" (EIP-7702): a pointer to MetaMask's one contract for it. The wallet's key
 * still moves everything in it. USDC asks that contract about a signature, and it says yes to that key and to nothing else: tried on Base Sepolia against
 * the real USDC on 2 January 2027.
 */
const METAMASK_ACTIVATED = '0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b';
/** Whether a contract stands at an address, by the code that lies there. A wallet lent to any other code than MetaMask's counts as one. */
export const isContractCode = (code: string): boolean => !['0x', '0x0', '', METAMASK_ACTIVATED].includes(code.toLowerCase());
