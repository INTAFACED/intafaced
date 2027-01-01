// Every screen the ruler opens and every press it counts, for a computer and a phone. The recording walks the same list, so whatever a step asks
// the services for has its answer there. `stands`: the words that are on the screen once somebody can read what they came for.
export const SIZES = {
  laptop: { viewport: { width: 1710, height: 980 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
};

const button = (name) => ({ role: 'button', name });
const tab = (name) => ({ role: 'tab', name });

export const SCREENS = {
  laptop: [
    { name: 'sign-in', path: '/login', visitor: true, stands: [/Password/] },
    {
      name: 'home',
      path: '/home',
      stands: [/Dollars in trading\s+\$\d/, /BTC\s+Long/, /Bitcoin\s*BTC\s+4\d,\d{3}/, /Open positions/],
      live: 10,
      presses: [
        ['Markets', tab('Markets')],
        ['Money', tab('Money')],
        ['Activity', tab('Activity')],
        ['Home', tab('Home')],
        ['a coin', button(/^Bitcoin\s*BTC/)],
        ['Close the coin', button('Close'), 'first'],
        ['Buy', button('Buy'), 'first'],
        ['Close Buy', { key: 'Escape' }],
        ['Search', { key: 'Control+K' }],
        ['the first letter', { key: 'b' }],
        ['two more letters', { type: 'tc' }],
        ['a question', { type: ' am i safe' }],
        ['Clear Search', { key: 'Escape' }],
        ['Close Search', { key: 'Escape' }],
        ['the desk', button('Open the desk')],
      ],
    },
    { name: 'markets', path: '/trade', stands: [/ZEC/, /8\d\d\.\d\d/, /Indexes/], live: 10 },
    { name: 'money', path: '/money', stands: [/Free in trading/, /\$7,3\d\d\.\d\d/, /BTC long/] },
    { name: 'activity', path: '/money/activity', stands: [/SOL bought/, /ETH bought/] },
    { name: 'account', path: '/uc/account', stands: [/Your wallet/, /Write to us/, /Bought 8 SOL/] },
    { name: 'coin', path: '/coin/BTC', stands: [/Stop loss/, /4\d,\d00\b/, /15 min/] },
    // Who comes for the first time: the desk's own files and prices, and nobody's money.
    { name: 'first visit', path: '/trade/futures', visitor: true, stands: [/Order book/, /4\d,\d{3}\s+\d+\.\d{5}/] },
    {
      name: 'desk',
      path: '/trade/futures',
      stands: [/Order book/, /Long\s+0\.02/, /Allow trading/, /4\d,\d{3}\s+\d+\.\d{5}/],
      live: 10,
      presses: [
        ['another market', button(/^ETH\s+1,5/)],
        ['back to BTC', button(/^BTC\s+4/)],
        ['15 minutes', button('15m'), 'first'],
        ['Open orders', { role: 'tab', name: /^Open orders/ }],
        ['Positions', { role: 'tab', name: /^Positions/ }],
        ['Sell', button('Sell / Short')],
        ['Buy', button('Buy / Long')],
        ['an amount', { fill: { role: 'textbox', name: /./, within: 'form' }, text: '50' }],
        // The recorded person hasn't allowed this browser to trade: no key is in a public recording. Closing shows its review all the same.
        ['half of a trade', button(/^Close half of/), 'first'],
        ['Close the review', { key: 'Escape' }],
        ['Search', { key: 'Control+K' }],
        ['the first letter', { key: 's' }],
        ['Close Search', { key: 'Escape' }],
        ['Home', button('Home')],
      ],
    },
  ],
  phone: [
    { name: 'sign-in', path: '/login', visitor: true, stands: [/Password/] },
    {
      name: 'home',
      path: '/home',
      stands: [/Everything you have\s+\$\d/, /Open positions/, /BTC\s*1×\s*Long/, /ETH\s*1×\s*Long/],
      live: 10,
      presses: [
        ['Markets', button('Markets')],
        ['Money', button('Money')],
        ['Activity', button('Activity')],
        ['Home', button('Home')],
        ['Add', button('Add'), 'first'],
        ['Close Add', { key: 'Escape' }],
        ['Buy', button('Buy'), 'first'],
        ['Close Buy', { key: 'Escape' }],
        ['a trade', button(/^BTC\s*1×\s*Long/)],
        ['Close the trade', { key: 'Escape' }],
        ['Search', { role: 'combobox', name: 'Search or say what to do' }],
        ['the first letter', { key: 'b' }],
      ],
    },
    { name: 'markets', path: '/trade', stands: [/Zcash/, /Bitcoin/, /Most traded/], live: 10 },
    { name: 'money', path: '/money', stands: [/Balances/, /INTAFACED\s+\$\d/] },
    { name: 'activity', path: '/money/activity', stands: [/SOL bought/, /ETH bought/] },
    { name: 'coin', path: '/coin/BTC', stands: [/Stop loss/, /4\d,\d00\b/, /Position/] },
  ],
};

/** Bench only: the three-month account that bench/full.walk.mjs records. */
if (process.env.FULL) {
  const of = (size, name) => SCREENS[size].find((one) => one.name === name);
  const step = (screen, name, what, which) =>
    (screen.presses[screen.presses.findIndex((one) => one[0] === name)] = [name, what, ...(which ? [which] : [])]);
  const [home, desk, phone] = [of('laptop', 'home'), of('laptop', 'desk'), of('phone', 'home')];
  home.stands = [/Dollars in trading\s+\$\d/, /BTC\s+Long/, /What you own/, /Open positions/];
  step(home, 'a coin', button(/^Bitcoin\s*2\.2/), 'first');
  step(home, 'Close the coin', { key: 'Escape' });
  of('laptop', 'money').stands = [/Can leave now/, /Margin in use/];
  of('laptop', 'activity').stands = [/Win rate/];
  of('laptop', 'account').stands = [/Your wallet/, /Write to us/];
  of('laptop', 'coin').stands = [/Stop loss/, /15 min/];
  desk.stands = [/Order book/, /Long\s+0\.25/, /Allow trading/, /4\d,\d{3}\s+\d+\.\d{5}/];
  step(desk, 'another market', button(/^ETH\s+1,[56]/), 'first');
  step(desk, 'back to BTC', button(/^BTC\s+4/), 'first');
  phone.stands = [/Everything you have\s+\$\d/, /Open positions/, /BTC\s*10×\s*Long/];
  // A dot for what is new stands in its name.
  step(phone, 'Home', button(/Home$/));
  step(phone, 'a trade', button(/^BTC\s*10×\s*Long/), 'first');
  of('phone', 'money').stands = [/You can spend/];
  of('phone', 'activity').stands = [/Activity/];
  of('phone', 'coin').stands = [/Stop loss/, /Position/];
}

/** Takes one step of a screen on an open page. `false`: what it presses isn't there. */
export async function press(page, step, size) {
  const [, what] = step;
  if (what.key) return (await page.keyboard.press(what.key), true);
  if (what.type) return (await page.keyboard.type(what.type), true);
  const one = targetOf(page, step);
  if ((await one.count()) === 0) return false;
  const box = await one.boundingBox({ timeout: 2000 });
  if (!box) return false;
  const view = page.viewportSize();
  if (box.y < 0 || box.y + Math.min(box.height, 20) > view.height) {
    await one.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    Object.assign(box, await one.boundingBox());
  }
  const [x, y] = [box.x + Math.min(box.width / 2, 60), box.y + box.height / 2];
  if (size === 'phone') await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  if (what.fill) {
    await page.keyboard.press('Control+a');
    await page.keyboard.type(what.text);
  }
  return true;
}

export function targetOf(page, [, what, which]) {
  if (what.key || what.type) return null;
  const target = what.fill ?? what;
  const all = what.submit
    ? page.locator(`${what.submit} button[type=submit]`)
    : (target.within ? page.locator(target.within).first() : page).getByRole(target.role, {
        name: target.name,
        exact: typeof target.name === 'string',
      });
  const seen = all.filter({ visible: true });
  return which === 'last' ? seen.last() : seen.first();
}
