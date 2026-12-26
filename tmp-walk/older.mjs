// A browser that used the page of last night: its wallets lie there under their old names, without any note of which group they are in.
import { wait, walk } from './lib.mjs';
const size = process.argv[2] ?? 'laptop';
await walk(size, 'older', async (w) => {
  const { p, ok, btn, shot, text, until, main, phone } = w;
  const leader = () => btn(phone ? 'Leader’s side' : 'Leader'), group = (n) => until(`the group ${n}`, async () => (await text('.group-room .hero h1')).startsWith(n));
  await w.lead('Last night'); await btn('Member').click(); await w.buyReady(); await main().click(); await until('the receipt', async () => /^Bought/.test(await text('.steps .pane')));
  const kept = await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (!/^partner-desk\.(wallet|nonce|agent|posts)\./.test(k)) localStorage.removeItem(k); return Object.keys(localStorage).map((k) => k.replace(/0x[0-9a-f]+/g, '0x…')).sort(); });
  w.say('as last night:', kept.join(', ')); ok('the old names', kept.includes('partner-desk.wallet.leader') && kept.includes('partner-desk.wallet.member'), kept);
  await p.goto(p.url().split('#')[0]); await p.reload(); await p.locator('.live').first().waitFor(); await wait(1500); await shot('opened-again'); w.say('opens with:', (await text()).slice(0, 260));
  // A new group, and its member.
  if (await btn('Compare').isVisible()) await btn('Compare').click(); await wait(400); await w.lead('This morning'); await wait(500); await shot('new-group');
  await btn(await btn('Join it as a member').isVisible() ? 'Join it as a member' : 'Member').click(); await wait(1500); await shot('its-member'); w.say('the member’s side:', (await text('.steps')).slice(0, 500), '| press:', await w.mainSays());
  await w.buyReady(); await main().click(); await until('the receipt', async () => /^Bought/.test(await text('.steps .pane'))); const got = /to your leader \/ \$([\d.]+)/.exec(await text('.steps'))?.[1];
  ok('it bought in the new group', /This morning/.test(await text('.steps')), await text('.steps')); await main().click(); await group('This morning'); await btn('Close today now').click();
  await until('the exact pay', async () => (await text('.hero .fig')).replace(/[^\d.]/g, '') === got, 30); ok(`the exact pay ${got}`, true); await shot('closed');
});
