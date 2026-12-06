// What the TEST venue must hold on the TEST chain before INTAFACED's TEST builder fees are claimed (reward-funds.mjs).
//
// (Failure it prevents: J-campaigns-18 on main, run 47576460859. The first attempt earned 8.9985 TEST USDC of builder fees
// and failed before claiming them; the retry earned as much again, sent the fixed 10 TEST USD to the venue's deposit
// address and claimed both attempts' fees. svc-trade's sweep then asked the venue to withdraw about 16 above the float,
// which the deposit address could not pay (packages/venue-sim chain-deposits.ts leaves a withdrawal pending while the
// address holds less), so the rewards wallet stayed empty and the reward stayed owed for the whole six minutes.)

/** TEST USD's decimals on the stack's TEST chain. */
const TOKEN_DECIMALS = 6;

/** `amount`, a non-negative decimal string, in TEST USD units, rounded up to a whole unit. */
function unitsUp(amount) {
  const text = String(amount ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`claimCoverUnits: ${JSON.stringify(amount)} is not a non-negative decimal`);
  const [whole, frac = ''] = text.split('.');
  const kept = BigInt(whole + frac.slice(0, TOKEN_DECIMALS).padEnd(TOKEN_DECIMALS, '0'));
  return /[1-9]/.test(frac.slice(TOKEN_DECIMALS)) ? kept + 1n : kept;
}

/**
 * The TEST USD units (6 decimals) to put behind a claim of `unclaimed`, the TEST venue's own unclaimed builder fee in
 * USDC (a decimal string, from its `/builder-totals`), when our builder account already holds `free` USDC there: the
 * sweep withdraws at most both less the float, so both are covered, each rounded up to a whole unit, whichever attempt
 * or file earned them. Zero when both are zero; a negative or malformed amount throws.
 */
export function claimCoverUnits(unclaimed, free = '0') {
  return unitsUp(unclaimed) + unitsUp(free);
}
