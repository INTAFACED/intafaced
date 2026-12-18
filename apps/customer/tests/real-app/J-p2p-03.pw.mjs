// World: freeze, gates
import { randomUUID } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, fromUnits, fund, journeyState, tool, toUnits } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import {
  METHOD,
  p2p,
  readyTaker,
  refusalCode,
  registerTestMethod,
  restorePasskey,
  retireTestMethod,
  testInstrument,
  testReference,
} from './p2p.mjs';

// J-p2p-03, in the running app (docs/roadmap/journeys.json): I post an ad to buy or sell. One test per step part,
// titled "J-p2p-03 #<n>", run in order on one verified TEST advertiser with TEST 1000 USDT and a saved TEST bank
// transfer (`local-test-gates.mjs p2p` registers the method). Nothing is reserved at post: the escrow locks per order
// at take, so the ad's quantity is checked against the free balance and no coin moves.
const J = 'J-p2p-03';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const FUNDS = '1000';
const AD = { price: '0.93', min: '10', max: '100', total: '500' };
// A part of a step whose door is not built yet refuses at once, so the run stays short.
const UNBUILT = { timeout: 5_000 };
// #3: the pair whose TEST reference the step moves, the reference it starts from (the stack's seeded USD ad at 1 stays
// inside the band at it and at 0.95, where the step moves it), and how long one sweep may take (the
// stack's P2P_SWEEP_INTERVAL_SECONDS is 30) plus slack.
const PAIR = 'USDT/USD';
const REFERENCE = '1.05';
const SWEEP_WAIT = 90_000;

test.describe.configure({ mode: 'default' });

test.beforeAll(() => {
  tool('local-test-gates.mjs', 'p2p');
});

function journey() {
  const state = run.read();
  if (!state.seller) throw new Error(`${J} #1 made no advertiser, so this step has nothing to act on`);
  return state;
}

/** The advertiser's svc-p2p client. `bare` sees refusals as they are; nothing is accepted on the person's behalf. */
const advertiser = async (state) => p2p(await api(state.seller));

/** A sell ad's fields as the form sends them, with this run's marker in the terms so its ads can be told apart. */
const sellAd = (state, extra = {}) => ({
  side: 'sell',
  asset: 'USDT',
  fiatCurrency: 'EUR',
  priceType: 'fixed',
  price: AD.price,
  minAmount: AD.min,
  maxAmount: AD.max,
  totalAmount: AD.total,
  methods: [METHOD],
  terms: `TEST terms ${state.marker}: pay from an account in your own name.`,
  ...extra,
});

/** This advertiser's ads that carry `marker` in their terms, as the board pages them. */
async function adsMarked(state, marker) {
  const s = await advertiser(state);
  const page = await s.query('offers.page', { makerId: state.sellerId, limit: 200 });
  return page.offers.filter((offer) => offer.terms.includes(marker));
}

/** Fills the post-an-ad form for a sell ad of USDT for EUR, paid by the stack's TEST bank transfer. */
/** A decimal string as the customer app shows amounts: the whole part grouped by thousands (1000 is 1,000). */
const grouped = (decimal) => decimal.replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, ','));

// The fiat field is a three-letter text box until the fiat list loads, then a list. selectOption throws at once on the
// text box instead of waiting, so the step reaches for the list by its role: only the loaded list is a combobox.
const fiatPicker = (form) => form.getByRole('combobox', { name: 'Fiat currency', exact: true });

/** Opens Post an ad as a trader does: the P2P board from the menu, its Verification row, then the sheet's Post your own offer link. */
async function openPostAd(page) {
  await page.goto('/p2p');
  await page.getByTestId('p2p-verification').click();
  await page.getByRole('dialog').getByRole('link', { name: 'Post your own offer', exact: true }).click();
  await expect(page).toHaveURL(/\/uc\/ad\/create$/);
}

async function fillAd(page, terms) {
  const form = page.getByTestId('offer-form');
  await expect(form).toBeVisible();
  await form.getByLabel('Sell crypto and receive fiat').check();
  await form.getByLabel('Asset').fill('USDT');
  await fiatPicker(form).selectOption('EUR');
  await form.getByLabel('Fixed price').check();
  await form.getByLabel('Price per unit').fill(AD.price);
  await form.getByLabel('Minimum per order').fill(AD.min);
  await form.getByLabel('Maximum per order').fill(AD.max);
  await form.getByLabel('Total quantity (optional)').fill(AD.total);
  // Exactly the stack's TEST bank transfer the advertiser holds an account for: the TEST content also registers
  // "TEST bank transfer (local test, not a real rail)", which this advertiser has no details for.
  await form.getByLabel('TEST bank transfer', { exact: true }).check();
  await form.getByLabel('Notes and terms (optional)', { exact: true }).fill(terms);
  return form;
}

test('J-p2p-03 #1 Post an ad shows the posting checklist for the coin and fiat; an unmet item and an unset fiat refuse', async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  // The advertiser: verified, TEST 1000 USDT, and a TEST bank account to be paid on.
  const seller = await signUp(page, 'p2p03s');
  await verify(page, seller);
  expect(fund(seller.email, 'USDT', FUNDS).tx).toBeTruthy();
  const session = await api(seller);
  const s = p2p(session);
  await testInstrument(s, seller);
  const me = await session.get('/api/identity/trpc/me');
  // The TEST passkey saving the account made: a later step that changes a payment method confirms with it, since an
  // account with a passkey adds another only after confirming.
  run.reset({ seller, sellerId: me.body.result.data.userId, marker: randomUUID().slice(0, 8), sellerPasskey: s.passkey().saved() });

  // The checklist for USDT/EUR: every requirement, with the current value and the target. TEST thresholds for EUR
  // (tooling/profiles/test-owner-values/p2p.json): a verified level, no finished orders, a 0% completion rate and at
  // most 100 open ads; then the region the jurisdiction gate admitted. The thresholds are per fiat, the same for every coin.
  const checklist = await s.bare.query('merchants.postingEligibility', { fiatCurrency: 'EUR' });
  expect(checklist.status, 'svc-p2p has no posting checklist yet (P-ads-merchant-12)').toBe(200);
  expect(checklist.body.result.data.policy).toBe('thresholds');
  const checks = checklist.body.result.data.checks;
  expect(checks.map((check) => check.id)).toEqual(['kyc_tier', 'completed_orders', 'completion_rate', 'online_ads', 'jurisdiction']);
  const byId = Object.fromEntries(checks.map((check) => [check.id, check]));
  // `verify` raises the advertiser to the full level, above the basic EUR needs.
  expect(byId.kyc_tier).toMatchObject({ state: 'met', current: 'full', required: 'basic' });
  expect(byId.completed_orders).toMatchObject({ state: 'met', current: '0', required: '0' });
  // The completion rate target: 0%, met with no finished order yet (no rate to show).
  expect(byId.completion_rate).toMatchObject({ state: 'met', current: null, required: '0' });
  // The EUR market's quota: no ad of this advertiser's open yet, at most 100.
  expect(byId.online_ads).toMatchObject({ state: 'met', current: '0', required: '100' });
  expect(byId.jurisdiction).toMatchObject({ state: 'met', current: expect.stringMatching(/^[A-Z]{2}$/), reason: 'region.allowed' });

  // In the app: the checklist asks for a fiat, then shows each requirement with both numbers.
  await signIn(page, seller);
  await openPostAd(page);
  const panel = page.getByTestId('posting-checklist');
  await expect(panel).toBeVisible(UNBUILT);
  await expect(panel).toContainText('Pick a fiat currency');
  await fiatPicker(page.getByTestId('offer-form')).selectOption('EUR');
  await expect(panel).toContainText('What posting an ad in EUR needs');
  await expect(panel.locator('[data-check]')).toHaveCount(checks.length);
  await expect(panel.locator('[data-check="kyc_tier"]')).toContainText('Met. You: full. Needed: basic.');
  await expect(panel.locator('[data-check="completed_orders"]')).toContainText('Met. You: 0. Needed: 0.');
  await expect(panel.locator('[data-check="completion_rate"]')).toContainText('Met. You: not available. Needed: 0%.');
  await expect(panel.locator('[data-check="online_ads"]')).toContainText('Met. Open now: 0. At most: 100.');
  await expect(panel.locator('[data-check="jurisdiction"]')).toContainText(
    `Met. Ads may be posted from your region (${byId.jurisdiction.current}).`,
  );

  // A second advertiser who has accepted the advertiser terms, holds TEST 1000 USDT and TEST bank accounts in GBP and
  // CHF. GBP publishes one finished order (TEST), which a new advertiser lacks; CHF publishes nothing.
  const other = await signUp(page, 'p2p03g');
  await verify(page, other);
  expect(fund(other.email, 'USDT', FUNDS).tx).toBeTruthy();
  const otherSession = await api(other);
  const otherId = (await otherSession.get('/api/identity/trpc/me')).body.result.data.userId;
  const o = p2p(otherSession);
  await testInstrument(o, other, 'GBP');
  await testInstrument(o, other, 'CHF');
  const { version } = await o.query('merchants.advertiserTerms');
  await o.mutate('merchants.acceptAdvertiserTerms', { version });
  const ad = (fiatCurrency) => ({ ...sellAd(run.read(), { fiatCurrency }), idempotencyKey: `${J}:${fiatCurrency}:${other.handle}` });

  // The unmet item refuses with both numbers, the same the checklist shows, and nothing is posted.
  const gbp = await o.query('merchants.postingEligibility', { fiatCurrency: 'GBP' });
  expect(gbp.checks).toContainEqual({
    id: 'completed_orders',
    state: 'not_met',
    current: '0',
    required: '1',
    reason: 'p2p.posting_threshold_not_met',
  });
  const unmet = await o.raw.mutate('offers.create', ad('GBP'));
  expect(refusalCode(unmet)).toBe('p2p.posting_threshold_not_met');
  expect(unmet.body.error.data.p2pLimit).toEqual({ until: null, currency: 'GBP', check: 'completed_orders', current: '0', required: '1' });
  // The unset policy refuses naming the fiat, and nothing is posted.
  expect((await o.query('merchants.postingEligibility', { fiatCurrency: 'CHF' })).policy).toBe('unset');
  const unset = await o.raw.mutate('offers.create', ad('CHF'));
  expect(refusalCode(unset)).toBe('p2p.config_unset');
  expect(unset.body.error.data.p2pLimit).toEqual({ until: null, currency: 'CHF' });
  expect(unset.body.error.message).toContain('CHF');
  expect((await o.query('offers.page', { makerId: otherId, limit: 200 })).offers).toEqual([]);

  // In the app, as the second advertiser: GBP shows the unmet item with both numbers; CHF says ads in it are refused.
  await signIn(page, other);
  await openPostAd(page);
  const form = page.getByTestId('offer-form');
  await fiatPicker(form).selectOption('CHF');
  await expect(panel).toContainText('The operator has not published posting requirements for CHF, so ads in CHF are refused.');
  await fiatPicker(form).selectOption('GBP');
  await expect(panel).toContainText('What posting an ad in GBP needs');
  await expect(panel.locator('[data-check="completed_orders"]')).toContainText('Not met. You: 0. Needed: 1.');
  await stepPicture();
});

test('J-p2p-03 #2 posting before accepting the advertiser terms refuses and opens them with their version; accepting records it', async ({
  page,
}) => {
  const state = journey();
  const s = await advertiser(state);
  const terms = await s.bare.query('merchants.advertiserTerms');
  expect(terms.status, 'svc-p2p has no advertiser terms yet (P-ads-merchant-01)').toBe(200);
  const { version, acceptedAt } = terms.body.result.data;
  expect(version).toBeTruthy();
  expect(acceptedAt).toBeNull();
  // Straight to the service, the same refusal the form gets.
  const refused = await s.bare.mutate('offers.create', {
    ...sellAd(state),
    advertiserTermsVersion: version,
    idempotencyKey: `${J}:unaccepted:${state.seller.handle}`,
  });
  expect(refusalCode(refused)).toBe('p2p.terms_not_accepted');

  // In the app: fill the form, review it, post. The terms open with their version, and accepting records it.
  await signIn(page, state.seller);
  await openPostAd(page);
  await fillAd(page, `TEST terms ${state.marker}-unaccepted`);
  await page.getByTestId('offer-submit').click();
  await expect(page.getByTestId('offer-summary')).toBeVisible();
  await page.getByTestId('offer-confirm').click();
  const dialog = page.getByTestId('advertiser-terms');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`Terms ${version}`);
  await dialog.getByRole('button', { name: 'I accept these terms' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('offer-summary')).toContainText(`You accepted advertiser terms ${version}`);
  const after = await s.query('merchants.advertiserTerms');
  expect(after).toMatchObject({ version, acceptedAt: expect.any(String) });
  // Nothing was posted by the refused attempt.
  expect(await adsMarked(state, `${state.marker}-unaccepted`)).toHaveLength(0);
});

test('J-p2p-03 #3 a floating price resolves to an exact decimal; a price outside the guard rails, or a reference move outside the deviation, hides the ad with the reason', async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const state = journey();
  const s = p2p(await api(state.seller), await restorePasskey(state.sellerPasskey));
  // In USDT/USD, which no other journey posts in, so moving its TEST reference hides no one else's ad. USD's TEST posting
  // policy asks nothing (tooling/profiles/test-owner-values/p2p.json); the advertiser gets a TEST USD account to be paid on.
  await testInstrument(s, state.seller, 'USD');
  run.write({ sellerPasskey: s.passkey().saved() });
  const marker = `${state.marker}-price`;
  // Small sizes: the step is about price, so no order or balance limit comes near.
  const usdAd = (tag, extra) =>
    sellAd(state, {
      fiatCurrency: 'USD',
      minAmount: '1',
      maxAmount: '5',
      totalAmount: '20',
      terms: `TEST terms ${marker}-${tag}`,
      ...extra,
    });
  const posted = [];
  const post = async (tag, extra) => {
    const ad = await s.mutate('offers.create', { ...usdAd(tag, extra), idempotencyKey: `${J}:price-${tag}:${state.seller.handle}` });
    posted.push(ad.id);
    return ad;
  };
  try {
    // No reference published for the pair: a floating ad refuses with that reason and nothing is listed; a fixed one posts.
    await testReference(PAIR, null);
    const floatingWithout = await s.raw.mutate('offers.create', {
      ...usdAd('no-reference', { priceType: 'float', price: '1.025' }),
      idempotencyKey: `${J}:price-no-reference:${state.seller.handle}`,
    });
    expect(refusalCode(floatingWithout)).toBe('p2p.reference_price_unavailable');
    expect(await adsMarked(state, `${marker}-no-reference`)).toHaveLength(0);
    // From the form: the summary says why and points to a fixed price, and nothing is listed.
    await signIn(page, state.seller);
    await openPostAd(page);
    const form = await fillAd(page, `TEST terms ${marker}-form`);
    await fiatPicker(form).selectOption('USD');
    await form.getByLabel('Follows a reference (multiplier)').check();
    await form.getByLabel('Multiplier on the reference price').fill('1.025');
    await page.getByTestId('offer-submit').click();
    await page.getByTestId('offer-confirm').click();
    await expect(page.getByTestId('offer-summary').getByRole('alert')).toContainText(
      'No market price is published for this coin and currency, so a floating price cannot be worked out. Choose a fixed price instead.',
    );
    expect(await adsMarked(state, `${marker}-form`)).toHaveLength(0);
    expect(await post('fixed-no-reference', { price: '1.15' })).toMatchObject({ status: 'active', pauseReason: null });

    // TEST reference 1.05 USD per USDT. A floating ad at +2.5% resolves to exactly 1.07625, and the board says so.
    await testReference(PAIR, REFERENCE);
    const floating = await post('floating', { priceType: 'float', price: '1.025' });
    expect(floating).toMatchObject({ status: 'active', pauseReason: null });
    const [listed] = (await adsMarked(state, `${marker}-floating`)).filter((ad) => ad.id === floating.id);
    expect(toUnits(listed?.referencePrice ?? '0')).toBe(toUnits(REFERENCE));
    expect(toUnits(listed?.resolvedPrice ?? '0')).toBe(toUnits('1.07625'));

    // Outside the guard rails (the TEST band: 1000 bps, 10% either way): a floating ad at +20% is posted hidden with the
    // reason, never listed, and resuming it is refused while it stays outside.
    const far = await post('outside', { priceType: 'float', price: '1.2' });
    expect(far).toMatchObject({ status: 'paused', pauseReason: 'price_out_of_range' });
    expect(await adsMarked(state, `${marker}-outside`)).toHaveLength(0);
    expect(refusalCode(await s.raw.mutate('offers.resume', { offerId: far.id }))).toBe('p2p.price_out_of_range');

    // A fixed ad at 1.15 is 9.5% from the reference and listed. The reference moves to 0.95: 1.15 is now 21% away, outside the
    // deviation, and within one sweep (P2P_SWEEP_INTERVAL_SECONDS, 30 s on the stack) the ad is hidden with the reason.
    const fixed = await post('fixed', { price: '1.15' });
    expect(fixed).toMatchObject({ status: 'active', pauseReason: null });
    await testReference(PAIR, '0.95');
    await expect
      .poll(async () => (await s.query('offers.get', { offerId: fixed.id })).pauseReason, { timeout: SWEEP_WAIT })
      .toBe('price_out_of_range');
    expect(await s.query('offers.get', { offerId: fixed.id })).toMatchObject({ status: 'paused' });
    expect(await adsMarked(state, `${marker}-fixed`)).toHaveLength(0);
    // The floating ad moves with its reference, so it stays listed, now at 0.97375 exactly.
    const [moved] = (await adsMarked(state, `${marker}-floating`)).filter((ad) => ad.id === floating.id);
    expect(toUnits(moved?.resolvedPrice ?? '0')).toBe(toUnits('0.97375'));

    // What the advertiser sees in My offers: the floating ad listed with its price now, and the hidden ads with why.
    await page.goto('/uc/ad');
    await expect(page.locator(`li[data-offer-id="${floating.id}"]`).getByTestId('p2p-offer-resolved-price')).toContainText('0.97375');
    for (const id of [fixed.id, far.id]) {
      const row = page.getByTestId('paused-offers').locator(`[data-offer-id="${id}"]`);
      await expect(row).toHaveAttribute('data-pause-reason', 'price_out_of_range');
      await expect(row.getByTestId('pause-reason')).toHaveText(
        'Hidden because its price is too far from the USD / USDT reference price. It stays off the board while its price is outside the allowed range.',
      );
    }
    await stepPicture();

    // The reference moves back to 1.05: within one sweep the fixed ad is listed again; the +20% ad stays hidden.
    await testReference(PAIR, REFERENCE);
    await expect.poll(async () => (await s.query('offers.get', { offerId: fixed.id })).status, { timeout: SWEEP_WAIT }).toBe('active');
    expect((await s.query('offers.get', { offerId: fixed.id })).pauseReason).toBeNull();
    expect(await s.query('offers.get', { offerId: far.id })).toMatchObject({ status: 'paused', pauseReason: 'price_out_of_range' });
  } finally {
    for (const offerId of posted) await s.raw.mutate('offers.close', { offerId });
    await testReference(PAIR, null);
  }
});

test('J-p2p-03 #4 a total above the free balance refuses with the free amount; the form shows what is free and that sell ads share it', async ({
  page,
  stepPicture,
}) => {
  const state = journey();
  const s = await advertiser(state);
  const refused = await s.raw.mutate('offers.create', {
    ...sellAd(state, { maxAmount: '1001', totalAmount: '1001', terms: `TEST terms ${state.marker}-over` }),
    idempotencyKey: `${J}:over-balance:${state.seller.handle}`,
  });
  expect(refusalCode(refused)).toBe('p2p.insufficient_balance');
  expect(refused.body.error.data.p2pLimit).toMatchObject({ available: FUNDS, shortBy: '1' });
  expect(await adsMarked(state, `${state.marker}-over`)).toHaveLength(0);
  await signIn(page, state.seller);
  await openPostAd(page);
  // The balance is shared: two sell ads may each promise most of it, since nothing is reserved at post, and the free
  // balance stays what was funded. Each order holds its coins only when it is taken.
  const shared = [];
  for (const n of [1, 2]) {
    const posted = await s.mutate('offers.create', {
      ...sellAd(state, { totalAmount: '600', terms: `TEST terms ${state.marker}-shared-${n}` }),
      idempotencyKey: `${J}:shared-${n}:${state.seller.handle}`,
    });
    expect(posted).toMatchObject({ status: 'active', totalAmount: '600', remainingAmount: '600' });
    shared.push(posted.id);
  }
  expect((await s.query('offers.sellBalance', { asset: 'USDT' })).available).toBe(FUNDS);
  for (const offerId of shared) await s.mutate('offers.close', { offerId });
  await signIn(page, state.seller);
  await openPostAd(page);
  const form = await fillAd(page, `TEST terms ${state.marker}-over-form`);
  const available = form.getByTestId('offer-available');
  await expect(available).toContainText('Free to sell: 1,000 USDT');
  await expect(available).toContainText('Nothing is held when you post. Each order holds its coins in escrow when someone takes it.');
  await expect(available).toContainText('All your sell ads of a coin share this free balance.');
  await stepPicture();
});

test('J-p2p-03 #4 the per-order limits for my level are shown, and a buy ad whose orders pass them refuses', async ({ page }) => {
  const state = journey();
  const s = await advertiser(state);
  // The level's per-order band, as svc-p2p reads it from the published table (TEST profile: 0.5 to 500 EUR).
  const level = await s.bare.query('limits.verification');
  expect(level.status, 'svc-p2p does not read the per-order limits for my level').toBe(200);
  const { currency, orderMin, orderMax } = level.body.result.data;
  // On a buy ad I am the buyer in every order, so my level caps each one: one coin past the level's maximum refuses.
  const marker = `${state.marker}-level`;
  const over = fromUnits((toUnits(orderMax) * 10n ** 18n) / toUnits(AD.price) + 10n ** 18n);
  const refused = await s.raw.mutate('offers.create', {
    ...sellAd(state, { side: 'buy', maxAmount: over, totalAmount: over, terms: `TEST terms ${marker}` }),
    idempotencyKey: `${J}:level:${state.seller.handle}`,
  });
  expect(refusalCode(refused), 'a buy ad past my level was not refused (P-ads-merchant-02)').toBe('p2p.verification_order_max');
  expect(refused.body.error.data.p2pLimit).toEqual({ until: null, min: orderMin, max: orderMax, currency });
  expect(await adsMarked(state, marker)).toHaveLength(0);
  // The form shows the same band before anything is posted.
  await signIn(page, state.seller);
  await openPostAd(page);
  await expect(page.getByTestId('offer-level-limits')).toContainText(`): ${grouped(orderMin)} to ${grouped(orderMax)} ${currency}.`);
});

test('J-p2p-03 #5 methods over the owner cap refuse; a taker below the requirement is refused with what they would need; a flagged phrase refuses with the rule class', async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const state = journey();
  const s = await advertiser(state);

  // Methods over the owner's cap. TEST cap for the stack (tooling/profiles/test-owner-values/p2p.json,
  // P2P_AD_MAX_METHODS): 3. Three more TEST methods are switched on so the form offers four; ticking all four refuses
  // with the cap, before any of them is looked up, and nothing is posted.
  const capMethods = ['a', 'b', 'c'].map((n) => ({ id: `test-cap-${n}`, label: `TEST cap transfer ${n.toUpperCase()}` }));
  for (const method of capMethods) await registerTestMethod(method.id, method.label);
  const capMarker = `${state.marker}-cap`;
  const overCap = await s.raw.mutate('offers.create', {
    ...sellAd(state, { methods: [METHOD, ...capMethods.map((method) => method.id)], terms: `TEST terms ${capMarker}` }),
    idempotencyKey: `${J}:methods-cap:${state.seller.handle}`,
  });
  expect(refusalCode(overCap), 'no owner cap on an ad’s methods yet (P-ads-merchant-04)').toBe('p2p.methods_over_cap');
  expect(overCap.body.error.data.p2pLimit).toEqual({ until: null, cap: '3' });
  await signIn(page, state.seller);
  await openPostAd(page);
  const capForm = await fillAd(page, `TEST terms ${capMarker}-form`);
  for (const method of capMethods) await capForm.getByLabel(method.label, { exact: true }).check();
  await page.getByTestId('offer-submit').click();
  await page.getByTestId('offer-confirm').click();
  await expect(page.getByTestId('offer-summary').getByRole('alert')).toContainText(
    'An ad may list at most 3 payment methods, and this one lists more. Remove some and post again. Nothing was posted.',
  );
  for (const method of capMethods) await retireTestMethod(method.id, 'low_demand');
  expect(await adsMarked(state, capMarker)).toHaveLength(0);
  expect(await adsMarked(state, `${capMarker}-form`)).toHaveLength(0);

  // A flagged phrase in the terms refuses with the rule class, never the phrase it matched, and nothing is listed.
  const marker = `${state.marker}-flagged`;
  const flagged = await s.raw.mutate('offers.create', {
    ...sellAd(state, { terms: `TEST terms ${marker}: message me on telegram before you pay` }),
    idempotencyKey: `${J}:flagged:${state.seller.handle}`,
  });
  if (flagged.status === 200) await s.mutate('offers.close', { offerId: flagged.body.result.data.id });
  expect(refusalCode(flagged), 'ad terms are not screened yet (P-ads-merchant-05)').toBe('p2p.content_rule_violation');
  expect(flagged.body.error.data.p2pLimit).toEqual({ until: null, ruleClass: 'messenger' });
  expect(JSON.stringify(flagged.body.error)).not.toMatch(/telegram/i);
  expect(await adsMarked(state, marker)).toHaveLength(0);

  // Notes (the terms), an auto-reply and counterparty requirements, set in the form: a taker needs at least 1 finished
  // order. The summary shows each, and the posted ad carries them.
  const reqMarker = `${state.marker}-requires`;
  const notes = `TEST terms ${reqMarker}: pay from an account in your own name.`;
  const autoReply = `TEST auto-reply ${reqMarker}: thanks, I release within ten minutes of your payment.`;
  await openPostAd(page);
  await fillAd(page, notes);
  await page
    .getByTestId('offer-form')
    .getByLabel(/^Auto-reply \(optional\)/)
    .fill(autoReply);
  const requirements = page.getByTestId('offer-requirements');
  await expect(requirements, 'the form has no counterparty requirements yet (P-ads-merchant-04)').toBeVisible(UNBUILT);
  await requirements.getByLabel('Fewest finished orders', { exact: true }).fill('1');
  await page.getByTestId('offer-submit').click();
  const summary = page.getByTestId('offer-summary');
  await expect(summary).toContainText(notes);
  await expect(summary).toContainText(autoReply);
  await expect(summary).toContainText('at least 1 finished order');
  await page.getByTestId('offer-confirm').click();
  await expect(page.getByTestId('offer-receipt')).toContainText('Listed');
  const [ad] = await adsMarked(state, reqMarker);
  expect(ad).toMatchObject({ terms: notes, autoReply, takerRequirements: { minCompletedOrders: '1' } });

  // A new verified taker with no finished order is refused with what they have and what they would need, and nothing is
  // reserved: the ad's remaining quantity and the advertiser's free balance stay as they were.
  const taker = await signUp(page, 'p2p03t');
  await verify(page, taker);
  const t = await readyTaker(await api(taker), taker);
  const refused = await t.raw.mutate('trades.take', { offerId: ad.id, tradeId: randomUUID(), amount: AD.min, method: METHOD });
  expect(refusalCode(refused)).toBe('p2p.requirement_not_met');
  expect(refused.body.error.data.p2pLimit).toEqual({ until: null, check: 'completed_orders', current: '0', required: '1' });
  expect((await t.query('offers.get', { offerId: ad.id })).remainingAmount).toBe(AD.total);
  expect((await s.query('offers.sellBalance', { asset: 'USDT' })).available).toBe(FUNDS);

  // In the app, as the taker: the order form refuses while they type, with both numbers.
  await signIn(page, taker);
  // The board's Verification row opens an offer by its ID; the form is submitted from its field, as Enter does.
  await page.goto('/p2p');
  await page.getByTestId('p2p-verification').click();
  const offerIdField = page.getByLabel('Offer ID', { exact: true });
  await offerIdField.fill(ad.id);
  await offerIdField.press('Enter');
  const take = page.getByTestId('take-offer');
  await take.locator('select').selectOption(METHOD);
  await take.getByTestId('take-fiat-amount').fill('20');
  const failure = take.getByTestId('take-failure');
  await expect(failure).toHaveAttribute('data-kind', 'requirementNotMet');
  await expect(failure).toContainText('This ad asks for at least 1 finished order; you have 0. Nothing was placed.');
  await failure.scrollIntoViewIfNeeded();
  await stepPicture();
  await s.mutate('offers.close', { offerId: ad.id });
});

test('J-p2p-03 #6 the summary lists every field; confirming twice posts one ad, listed on the board and in My Ads', async ({ page }) => {
  const state = journey();
  const marker = `${state.marker}-posted`;
  await signIn(page, state.seller);
  await openPostAd(page);
  await fillAd(page, `TEST terms ${marker}: pay from an account in your own name.`);
  await page.getByTestId('offer-submit').click();
  const summary = page.getByTestId('offer-summary');
  await expect(summary).toBeVisible();
  for (const text of ['Sell', 'USDT', 'EUR', AD.price, AD.min, AD.max, AD.total, 'TEST bank transfer', marker])
    await expect(summary).toContainText(text);
  await expect(summary).toContainText('Orders keep the terms they were placed on');
  // The same confirm twice, as a double tap: one ad.
  await page.getByTestId('offer-confirm').dblclick();
  const receipt = page.getByTestId('offer-receipt');
  await expect(receipt).toContainText('Listed');
  const ads = await adsMarked(state, marker);
  expect(ads).toHaveLength(1);
  expect(ads[0]).toMatchObject({ status: 'active', price: AD.price, totalAmount: AD.total, remainingAmount: AD.total });
  await expect(receipt).toContainText(ads[0].id);
  // A retry with the same key, as after a lost reply, answers the same ad.
  const s = await advertiser(state);
  const key = `${J}:replay:${state.seller.handle}`;
  const first = await s.mutate('offers.create', { ...sellAd(state, { terms: `TEST terms ${marker}-replay` }), idempotencyKey: key });
  const again = await s.mutate('offers.create', { ...sellAd(state, { terms: `TEST terms ${marker}-replay` }), idempotencyKey: key });
  expect(again.id).toBe(first.id);
  expect(await adsMarked(state, `${marker}-replay`)).toHaveLength(1);
  // Nothing is reserved at post: the free balance is what was funded.
  expect((await s.query('offers.sellBalance', { asset: 'USDT' })).available).toBe(FUNDS);
  // On the board, and in My Ads: the posted ad's own row, by its id, with its price and both limits in order: in the
  // money paid on the board (the coin limits at the ad's price), in the coin in My Ads.
  const limits = new RegExp(`(^|\\D)${AD.min}\\s*USDT\\s*–\\s*${AD.max}\\s*USDT`);
  await page.goto(`/p2p?makerId=${state.sellerId}`);
  const boardRow = page.locator(`[data-testid="p2p-offer-row"][data-offer-id="${ads[0].id}"]`);
  await expect(boardRow).toHaveCount(1);
  await expect(boardRow).toContainText(AD.price);
  await expect(boardRow.getByTestId('p2p-offer-limits')).toHaveText(/^9\.30? – 93(\.00)?(\sEUR)?$/);
  await page.goto('/uc/ad');
  const mineRow = page.locator(`li[data-testid="p2p-offer-row"][data-offer-id="${ads[0].id}"]`);
  await expect(mineRow).toHaveCount(1);
  await expect(mineRow).toContainText(AD.price);
  await expect(mineRow).toContainText(limits);
});
