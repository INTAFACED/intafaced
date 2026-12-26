import { open, wait } from './lib.mjs';
// The last look. First one person alone: the whole wish, and then a full group. Then somebody else on a phone through their link. Then one person alone on a phone.
const seats = (process.env.SEATS ?? ',,').split(',');
const bali = { timezoneId: 'Asia/Makassar' };
const money = async (w) => (await w.text('.hero .fig')).replace(/[^\d.]/g, '');
const more = (x, y) => Number(x) > Number(y);
const receipt = async (w) => {
  await w.until('the receipt', async () => /^Bought/.test(await w.text('.steps .pane')), 40);
  return /to your leader \/ \$([\d.]+)/.exec(await w.text('.steps'))?.[1];
};
async function wish(w, name) {
  const { p, btn, text, until } = w;
  const began = Date.now();
  await w.shot('first');
  await p.getByLabel('Your name or handle').fill('@nightshift');
  await w.lead(name);
  await until('its next step', () => btn('Join it as a member').isVisible());
  await wait(300);
  await w.shot('leader-new');
  await btn('Join it as a member').click();
  await p.locator('.invite h1').waitFor();
  await wait(300);
  await w.shot('invited');
  await w.buyReady();
  await w.shot('order');
  await w.main().click();
  const got = await receipt(w);
  await wait(300);
  await w.shot('bought');
  await w.main().click();
  await btn('Close today now').waitFor();
  await btn('Close today now').click();
  await until('the exact pay', async () => (await money(w)) === got, 60);
  await wait(400);
  await w.shot('closed');
  const took = ((Date.now() - began) / 1000).toFixed(0);
  w.ok(`${name}: link, join, buy, close and the exact pay $${got} in ${took} s`, /Matched/.test(await text('.really')), await text('.really'));
  w.say('hero:', (await text('.hero')).slice(0, 300));
}
let a, b, c;
try {
  a = await open('laptop', 'final', { seat: seats[0], ...bali });
  await wait(700);
  await wish(a, "Nino's group");
  await a.btn('make another group').click();
  await wait(500);
  await a.lead('Full House');
  await a.btn('let six made-up people join and trade').waitFor();
  await a.btn('let six made-up people join and trade').click();
  await a.until('the six', async () => /Six made-up people are in/.test(await a.text('.close-now')), 120);
  await a.shot('six-in');
  const hash = /#invite=[\w-]+/.exec(await a.p.locator('.bar .addr').innerText())[0];
  b = await open('phone', 'final-guest', { seat: seats[1], hash, ...bali });
  await b.until('the invitation', async () => /Full House/.test(await b.text('.invite h1')), 30);
  await wait(400);
  await b.shot('invitation');
  b.ok('the link opens the invitation at somebody’s first visit, and names who leads', /nightshift/.test(await b.text('.invite')), await b.text('.invite'));
  if (process.env.WHO !== 'old') {
    const told = `${await b.text('.steps')} ${await b.text('.may')}`;
    b.ok('it is the leader who sees something, and not the group', /@nightshift sees a number instead of you/.test(told) && /All @nightshift sees of a member/.test(told) && !/Full House sees/.test(told), told);
  }
  await b.buyReady();
  await b.main().click();
  const theirs = await receipt(b);
  await wait(300);
  await b.shot('bought');
  b.ok(`bought, $${theirs} to the leader`, Boolean(theirs));
  await a.btn('Close today now').click();
  await a.until('the pay', async () => /Matched/.test(await a.text('.really')), 60);
  await wait(600);
  await a.shot('full');
  const all = await money(a);
  const way = await a.text('.way');
  a.ok(`the leader of seven reads $${all}, with the guest’s $${theirs} in it`, more(all, theirs) && /7 \/ joined/.test(way) && /6 \/ trade/.test(way), way);
  a.say('members:', await a.text('.members'));
  a.say('really:', (await a.text('.really')).slice(0, 260));
} catch (e) {
  (a ?? b)?.ok('the walk', false, String(e.stack ?? e));
  await a?.shot('error').catch(() => 0);
  await b?.shot('error').catch(() => 0);
}
await a?.end();
await b?.end();
try {
  c = await open('phone', 'final-alone', { seat: seats[2], ...bali });
  await wait(700);
  await wish(c, 'Gold Coast');
  await c.p.goBack();
  await wait(600);
  c.ok('Back stays inside', /^http/.test(c.p.url()) && (await c.p.locator('.live').first().isVisible()), c.p.url());
} catch (e) {
  c?.ok('the walk', false, String(e.stack ?? e));
  await c?.shot('error').catch(() => 0);
}
await c?.end();
