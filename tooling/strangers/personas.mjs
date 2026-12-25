// 100 distinct stranger personas for testing INTAFACED with fresh minds.
// Each stranger receives ONLY:
//   - their persona background (never our code, never our internal names for screens/controls)
//   - ONE plain human sentence of what they want
//   - their Windows Chrome viewport / scaling / locale / keyboard profile

export const WINDOWS_PROFILES = Object.freeze({
  win100: { name: 'win-1080p-100', width: 1920, height: 953, deviceScaleFactor: 1, locale: 'en-US', keyboard: 'en-US' },
  win125: { name: 'win-1080p-125', width: 1536, height: 730, deviceScaleFactor: 1.25, locale: 'en-US', keyboard: 'en-US' },
  win150: { name: 'win-1080p-150', width: 1280, height: 593, deviceScaleFactor: 1.5, locale: 'en-US', keyboard: 'en-US' },
  smallLaptop: { name: 'win-1366-100', width: 1366, height: 641, deviceScaleFactor: 1, locale: 'en-US', keyboard: 'en-US' },
  german125: { name: 'win-1080p-125-de', width: 1536, height: 730, deviceScaleFactor: 1.25, locale: 'de-DE', keyboard: 'de-DE' },
  germanSmall: { name: 'win-1366-100-de', width: 1366, height: 641, deviceScaleFactor: 1, locale: 'de-DE', keyboard: 'de-DE' },
  wide80: { name: 'win-1440p-80', width: 2400, height: 1191, deviceScaleFactor: 0.8, locale: 'en-US', keyboard: 'en-US' },
  surface150: { name: 'win-surface-150', width: 1440, height: 800, deviceScaleFactor: 1.5, locale: 'en-US', keyboard: 'en-US' },
});

// Wave 1: First-five-minutes core 7 archetypes explicitly named in the brief.
const CORE_SEVEN = [
  {
    id: 1,
    slug: 'derivs-pro',
    wave: 1,
    difficulty: 'core',
    profile: WINDOWS_PROFILES.win100,
    traits:
      'Experienced crypto derivatives trader used to fast perpetuals exchanges; expects instant order entry, clear leverage and stop-loss controls, fast full close, and straightforward USDC withdrawal.',
    goal: 'Sign in, open a small Bitcoin long trade with a stop-loss, close the trade, and withdraw $25 to your wallet.',
    entryMode: 'signup',
    marketHint: 'BTC',
    sideHint: 'long',
  },
  {
    id: 2,
    slug: 'first-timer',
    wave: 1,
    difficulty: 'core',
    profile: WINDOWS_PROFILES.win125,
    traits:
      'Complete first-timer who has never traded futures before; reads labels carefully, worries about clicking something dangerous, and gets nervous if fees or balances look unclear.',
    goal: 'Sign in, place a tiny Bitcoin trade with a safety stop so you cannot lose much, close it right away, and pull $15 back out to your wallet.',
    entryMode: 'signup',
    marketHint: 'BTC',
    sideHint: 'long',
  },
  {
    id: 3,
    slug: 'impatient',
    wave: 1,
    difficulty: 'core',
    profile: WINDOWS_PROFILES.win125,
    traits:
      'Very impatient trader who hates waiting more than two seconds, double-clicks submit buttons when things feel slow, and expects immediate confirmation.',
    goal: 'Sign in fast, buy a little Ethereum with a stop-loss, close the position immediately, and withdraw $20 to your wallet.',
    entryMode: 'signin',
    marketHint: 'ETH',
    sideHint: 'long',
    impatientDoubleClick: true,
  },
  {
    id: 4,
    slug: 'reads-nothing',
    wave: 1,
    difficulty: 'core',
    profile: WINDOWS_PROFILES.smallLaptop,
    traits:
      'Skims zero paragraphs and ignores fine print; clicks the most obvious button on screen and only pauses when a form refuses to let them continue.',
    goal: 'Sign in, open a small Bitcoin trade with a stop, close it, and take $15 out to your wallet.',
    entryMode: 'signin',
    marketHint: 'BTC',
    sideHint: 'long',
  },
  {
    id: 5,
    slug: 'small-laptop',
    wave: 1,
    difficulty: 'core',
    profile: WINDOWS_PROFILES.smallLaptop,
    traits:
      'Trades on a cramped 1366x768 Windows laptop where vertical height is only 641px; struggles if buttons hide below the fold or scrollbars clip controls.',
    goal: 'Sign in, open a small Solana trade with a stop-loss, close it completely, and withdraw $20 to your wallet.',
    entryMode: 'signin',
    marketHint: 'SOL',
    sideHint: 'long',
  },
  {
    id: 6,
    slug: 'scale-125',
    wave: 1,
    difficulty: 'core',
    profile: WINDOWS_PROFILES.win125,
    traits:
      'Everyday Windows 11 laptop user at default 125% Windows scaling (1536x730 CSS); notices cramped panels, wrapped buttons, or overlapping numbers.',
    goal: 'Sign in, open a small Bitcoin short trade with a stop-loss, close it, and withdraw $25 to your wallet.',
    entryMode: 'signin',
    marketHint: 'BTC',
    sideHint: 'short',
  },
  {
    id: 7,
    slug: 'german-keyboard',
    wave: 1,
    difficulty: 'core',
    profile: WINDOWS_PROFILES.german125,
    traits:
      'German Windows user on a QWERTZ keyboard (de-DE); naturally types commas for decimals like "0,01" or "12,50", uses Ctrl+K to jump around, and expects clear European-readable numbers.',
    goal: 'Sign in, open a small Bitcoin trade with a stop-loss (trying comma decimals first if natural), close it, and withdraw $15 to your wallet.',
    entryMode: 'signin',
    marketHint: 'BTC',
    sideHint: 'long',
    germanDecimal: true,
  },
];

const EXTRA_ARCHETYPES = [
  ['futures-regular', 'win100', 'Experienced futures regular used to isolated margin and quick market closes.', 'ETH', 'short', 'standard'],
  ['fast-scalper', 'win125', 'Fast scalper who clicks rapidly and checks fill fees immediately.', 'BTC', 'long', 'standard'],
  ['onchain-native', 'win100', 'Self-custody trader who expects wallet prompts and clear mark prices.', 'SOL', 'long', 'standard'],
  [
    'stock-app-newbie',
    'win125',
    'Only ever bought shares on a simple consumer app; confused by crypto jargon like perp or margin.',
    'BTC',
    'long',
    'standard',
  ],
  ['spot-casual', 'smallLaptop', 'Occasional spot buyer who expects dollar amounts rather than coin sizes.', 'ETH', 'long', 'standard'],
  [
    'cautious-accountant',
    'win100',
    'Checks every single cent, fee, and post-trade balance before and after withdrawing.',
    'BTC',
    'long',
    'standard',
  ],
  [
    'ctrl-k-power-user',
    'win125',
    'Refuses to hunt menus; hits Ctrl+K right away to search markets, trade, and move money.',
    'BTC',
    'long',
    'hard',
  ],
  ['keyboard-only', 'win125', 'Prefers Tab, Shift+Tab, Enter, and Escape over clicking tiny icons.', 'ETH', 'long', 'hard'],
  ['scale-150-tiny', 'win150', 'Windows laptop at 150% scaling (1280x593 viewport) — very tight vertical height.', 'BTC', 'long', 'hard'],
  [
    'german-small-laptop',
    'germanSmall',
    'German QWERTZ user on a 1366x641 small Windows laptop typing commas in amounts and stops.',
    'ETH',
    'long',
    'hard',
  ],
  [
    'early-hold-releaser',
    'win125',
    'Clicks hold-to-confirm buttons briefly instead of holding them down on the first try.',
    'BTC',
    'long',
    'hard',
  ],
  [
    'back-button-abuser',
    'win125',
    'Uses Chrome Back and Forward buttons between rooms and expects nothing to break.',
    'SOL',
    'short',
    'hard',
  ],
  [
    'mid-flow-reloader',
    'win100',
    'Hits F5 / reload after opening the trade to verify the position and stop are really there.',
    'BTC',
    'long',
    'hard',
  ],
  [
    'typo-editor',
    'german125',
    'Types a wrong size and wrong stop price first, backspaces, edits both, then submits.',
    'ETH',
    'short',
    'hard',
  ],
  ['double-click-withdraw', 'win125', 'Impatiently clicks review and confirm twice on both trade and withdrawal.', 'BTC', 'long', 'hard'],
  [
    'tiny-amount-tester',
    'win125',
    'Tries the smallest possible trade and smallest withdrawal first to test if the platform is real.',
    'SOL',
    'long',
    'hard',
  ],
  [
    'stop-mover',
    'win100',
    'Opens a trade with a stop, tightens the stop once, then closes the whole trade and withdraws.',
    'BTC',
    'long',
    'hard',
  ],
  [
    'half-then-full-close',
    'win125',
    'Closes half the position first to test partial exit, then closes the rest and withdraws.',
    'ETH',
    'long',
    'hard',
  ],
  ['stock-perp-curious', 'win125', 'Wants to trade a stock perp like Nvidia with a stop-loss instead of Bitcoin.', 'NVDA', 'long', 'hard'],
  [
    'skeptic-verifier',
    'win100',
    'Never trusts a green checkmark; visits Money/Activity after closing to check exact PnL and fee before withdrawing.',
    'BTC',
    'short',
    'hard',
  ],
  [
    'multi-tab-checker',
    'win100',
    'Opens a second tab to check balances while the trade is open, then closes and withdraws.',
    'BTC',
    'long',
    'adversarial',
  ],
  [
    'wide-monitor-80',
    'wide80',
    'Ultrawide Windows monitor at 80% browser zoom (2400x1191); looks for awkward gaps or clipped popovers.',
    'ETH',
    'long',
    'hard',
  ],
  [
    'surface-150',
    'surface150',
    'Windows Surface laptop at 150% scaling; uses trackpad scrolling and expects large tap targets.',
    'BTC',
    'long',
    'hard',
  ],
  [
    'fresh-signup-german',
    'german125',
    'Brand-new German trader creating an account from scratch, making a wallet, trading with comma inputs, closing, and withdrawing.',
    'BTC',
    'long',
    'adversarial',
  ],
  [
    'fresh-signup-impatient',
    'win125',
    'Brand-new impatient user signing up from scratch and rushing straight into a stop-protected trade, close, and withdrawal.',
    'ETH',
    'long',
    'adversarial',
  ],
  [
    'limit-then-market',
    'win100',
    'Clicks Limit first by habit from pro exchanges, realizes they want an immediate fill, switches back to Market with a stop, closes, and withdraws.',
    'BTC',
    'long',
    'hard',
  ],
  [
    'wrong-stop-side-first',
    'win125',
    'Accidentally types a stop price on the wrong side of the market first, reads the refusal, fixes it, trades, closes, and withdraws.',
    'BTC',
    'long',
    'adversarial',
  ],
  [
    'short-seller-150',
    'win150',
    'Short-seller on 150% Windows scaling placing an ETH short with a stop above entry, closing, and withdrawing.',
    'ETH',
    'short',
    'adversarial',
  ],
  [
    'reads-nothing-de',
    'germanSmall',
    'German user who reads nothing, hits commas, clicks big buttons on a 1366px screen, closes, and withdraws.',
    'BTC',
    'long',
    'adversarial',
  ],
  [
    'rapid-cancel-reenter',
    'win125',
    'Opens review, cancels back to edit size, reviews again, executes with stop, closes, and withdraws.',
    'SOL',
    'long',
    'hard',
  ],
];

const AMOUNTS = ['12', '15', '18', '20', '25', '30', '14.50', '22.25'];

/** Generate the full roster of 100 distinct strangers (IDs 1..100). */
export function buildStrangersRoster(total = 100) {
  const roster = [...CORE_SEVEN];
  let idx = 0;
  while (roster.length < total) {
    const id = roster.length + 1;
    const [baseSlug, profileKey, traits, marketHint, sideHint, difficulty] = EXTRA_ARCHETYPES[idx % EXTRA_ARCHETYPES.length];
    const cycle = Math.floor(idx / EXTRA_ARCHETYPES.length) + 1;
    const withdrawAmt = AMOUNTS[(id + cycle) % AMOUNTS.length];
    const wave = id <= 7 ? 1 : id <= 27 ? 2 : id <= 57 ? 3 : id <= 85 ? 4 : 5;
    // Last 15 strangers (wave 5) are ALL hard/adversarial mixes across real Windows profiles!
    const effectiveDifficulty = wave === 5 && difficulty === 'standard' ? 'hard' : difficulty;
    const entryMode = baseSlug.startsWith('fresh-signup') || id % 9 === 0 ? 'signup' : 'signin';
    const sideWord = sideHint === 'short' ? 'short' : 'long';
    const coinWord = marketHint === 'BTC' ? 'Bitcoin' : marketHint === 'ETH' ? 'Ethereum' : marketHint === 'SOL' ? 'Solana' : 'Nvidia';
    const goal =
      baseSlug === 'stop-mover'
        ? `Sign in, open a small ${coinWord} ${sideWord} trade with a stop-loss, move the stop closer, close the trade, and withdraw $${withdrawAmt} to your wallet.`
        : baseSlug === 'half-then-full-close'
          ? `Sign in, open a small ${coinWord} ${sideWord} trade with a stop-loss, close half of it, then close the rest and withdraw $${withdrawAmt} to your wallet.`
          : `Sign in, open a small ${coinWord} ${sideWord} trade with a stop-loss, close the trade completely, and withdraw $${withdrawAmt} to your wallet.`;

    roster.push({
      id,
      slug: cycle === 1 ? baseSlug : `${baseSlug}-v${cycle}`,
      wave,
      difficulty: effectiveDifficulty,
      profile: WINDOWS_PROFILES[profileKey],
      traits,
      goal,
      entryMode,
      marketHint,
      sideHint,
      impatientDoubleClick: baseSlug.includes('impatient') || baseSlug.includes('double-click'),
      germanDecimal: profileKey.startsWith('german'),
      earlyHoldRelease: baseSlug === 'early-hold-releaser',
      useCtrlK: baseSlug === 'ctrl-k-power-user',
      reloadMidFlow: baseSlug === 'mid-flow-reloader',
      editStop: baseSlug === 'stop-mover',
      closeHalfFirst: baseSlug === 'half-then-full-close',
      wrongStopFirst: baseSlug === 'wrong-stop-side-first',
      cancelReviewFirst: baseSlug === 'rapid-cancel-reenter',
      multiTab: baseSlug === 'multi-tab-checker',
    });
    idx += 1;
  }
  return roster;
}

export const STRANGERS_ROSTER = Object.freeze(buildStrangersRoster(100));
