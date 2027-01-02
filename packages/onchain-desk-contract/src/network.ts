/**
 * The network that on-chain orders run on, and every contract that takes part. It stands here once: the service works with these addresses, and
 * the screen compares with them what it is asked to sign, so that no answer of a server can put another contract in their place.
 */
export const NETWORK = {
  /** Ethereum's test network. */
  chainId: 11_155_111,
  /** CoW Protocol's, from its published lists (`networks.json` of cowprotocol/composable-cow and cowdao-grants/cow-shed, read 22 December 2026). */
  cow: {
    settlement: '0x9008D19f58AAbD9eD0D60971565AA8510560ab41',
    vaultRelayer: '0xC92E8bdf79f0507f65a392b0ab4667716BFE0110',
    /** Which conditional orders an account has agreed to. */
    composable: '0xfdaFc9d1902f4e0b84f65F49f244b32b31013b74',
    /** Takes each part out of the wallet when it trades. */
    poller: '0xd8088f0d57dB91AC6404FB3a9723A890100a6bB3',
    /** Makes the order accounts. */
    accounts: '0x221c28Ec177CF7da6f837DfD0052Ba8F265Fb4CA',
  },
  /**
   * Ours, from packages/onchain-desk-solidity. Each address follows from the contract's code and what it was made with (CREATE2), so it is the
   * same wherever the contract is put, and another code there is impossible. A changed contract has another address, which the tests name.
   */
  ours: {
    repeatOrder: '0x61FCa4bafE6c7dAb826F161f7069ae246d182cD3',
    stopOrder: '0xc9Ef086E54E8F5c358F29F0220D8684bA1E20d62',
  },
  /**
   * The most the app signs for us, in hundredths of a percent, and who gets it. Both go into what a person signs, so a service can't name a higher figure or
   * somebody else. This is the TEST address of every test stack (`tooling/profiles/test-owner-values/trade.json`); the one for real money comes at the launch.
   */
  fee: { mostBps: 30, recipient: '0x116d8f7751E72306d499dD61aE826e46a726c632' },
  /** What can be traded, with Chainlink's dollar feed of each and how old its price may be, in seconds. */
  tokens: [
    {
      symbol: 'USDC',
      address: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
      decimals: 6,
      feed: '0xA2F78ab2355fe2f984D808B5CeE7FD0A93D5270E',
      maxPriceAge: 90_000,
    },
    {
      symbol: 'WETH',
      address: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14',
      decimals: 18,
      feed: '0x694AA1769357215DE4FAC081bf1f309aDC325306',
      maxPriceAge: 7_200,
    },
  ],
} as const;
