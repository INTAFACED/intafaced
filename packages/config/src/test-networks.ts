/** Every network the beta may touch. Its money is worth nothing. The page reads the same list as the services, so nothing is imported here. */
export const BETA_TESTNET_CHAIN_IDS: ReadonlyMap<number, string> = new Map([
  [11155111, 'Ethereum Sepolia'],
  [560048, 'Ethereum Hoodi'],
  [17000, 'Ethereum Holesky'],
  [84532, 'Base Sepolia'],
  [421614, 'Arbitrum Sepolia'],
  [11155420, 'OP Sepolia'],
  [80002, 'Polygon Amoy'],
  [998, 'HyperEVM testnet'],
]);
