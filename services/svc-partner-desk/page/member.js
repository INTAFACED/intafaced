/** What a member sees: the invitation, one step after the other, and their own trades with who was paid from each. */
import { Coin, Lens, T, candles, cash, clock, cost, day, dollars, draws, exact, h, many, put, short } from './kit.js';
import { MARKETS as NAMES, candlesFor, candlesOf, onPrice, orderFor, priceOf } from './market.js';
import { inDoubt } from './last-order.js';
import { go, lines, toTheName, watchPanes } from './page.js';
import {
  forgetTradingKey,
  hasBrowserWallet,
  hasTradingKey,
  isIn,
  last,
  lyingHere,
  makeTradingKey,
  person,
  showing,
  signApproval,
  signOut,
  store,
} from './person.js';
import { LEAST, said } from './said.js';
import { D, api, exchange, isPractice } from './service.js';
import { Act, AllOf, AsSeen, Can, Enter, KV, Leader, Pane, Press, Sheet, Told, back, state, toast } from './shared.js';

const STATE_WORDS = {
  prepared: 'made, but not signed',
  signed: 'signed, on its way',
  sent: 'sent, waiting for the exchange',
  unconfirmed: 'not answered yet',
  open: 'waiting in the order book',
  filled: 'filled',
  canceled: 'ended before it was filled completely',
  rejected: 'refused by the exchange',
  not_placed: 'not placed',
};
const OTHERS =
  'This press bought nothing. An order from another window of yours was still open, and this is what became of it. You can order again after it.';
export function makeMember() {
  const el = h('main.member');
  let group = null,
    me = null,
    stage = 'who',
    order = null,
    /** The order whose answer came straight to the press. Any other one is told as what became of an earlier press. */
    straight = null,
    /** An order of another window that a press here found still open. This press bought nothing itself, and that is said beside it. */
    others = null,
    off = null,
    waits = 0,
    shows = 0,
    trouble = null,
    ordered = { side: 'buy', coin: 'BTC', usd: '1000' };
  const By = () => h('p.by', null, 'led by ', h('b', null, group.ledBy ?? h('code', null, group.leader)));
  const Whose = () =>
    h(
      'p.small',
      null,
      group.ledBy
        ? `${group.ledBy} wrote this name, and INTAFACED hasn’t checked it. If you didn’t get the link from them, ask them before you join.`
        : 'Anybody can type a name, and make an address with the same ends. Compare the whole of it with the one your leader posted.',
    );
  const Costs = (t) => {
    const L = t.recipients.reduce((a, x) => a + D.of(x.perThousandDollars), 0n),
      take = D.of('0.45') + D.of(t.feePerThousandDollars);
    return [
      h('div.costs', null, h('span.fig', null, cost(take)), h('span.dim', null, 'for every $1,000, when you take the price')),
      h(
        'div.tube',
        { 'aria-hidden': 'true' },
        h('i', { style: 'flex-grow:45' }),
        h('i.two', { style: `flex-grow:${Number(D.say(L)) * 100}` }),
        h('i.three', { style: `flex-grow:${Number(t.intafacedPerThousandDollars) * 100}` }),
      ),
      h(
        'div.keys',
        null,
        h('span', null, h('i'), `${exchange(true)} `, h('b', null, '$0.45')),
        h('span', null, h('i.two'), 'your leader ', h('b', null, dollars(L))),
        h('span', null, h('i.three'), 'INTAFACED ', h('b', null, dollars(t.intafacedPerThousandDollars))),
      ),
      h(
        'p.small',
        { style: 'margin-top:9px' },
        `The last two are the app fee, ${t.feePercent}. When your order waits in the book, ${exchange()} takes $0.15 instead of $0.45.`,
      ),
    ];
  };
  const Full = (t, title = 'In full') =>
    Pane(
      '.words-of',
      title,
      `the app fee, ${t.feePercent}`,
      h(
        'div.list',
        { style: 'padding:0 18px 14px' },
        h(
          'ul',
          null,
          t.words.map((w) => h('li', null, w)),
        ),
        h(
          'div.payees',
          null,
          h('span.dim', null, 'Paid from the app fee:'),
          t.recipients.map((x) => h('code', null, h('b', null, x.sharePercent), ` ${x.address}`)),
        ),
      ),
    );
  const May = (told = true) =>
    Pane(
      '.may',
      'Who can do what',
      null,
      h('div.body', null, Can(group.ledBy ?? 'Leader'), AsSeen(group), told ? h('p.told', null, Told(group)) : null),
    );
  const Who = (o) => [
    KV('Your order', `${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.size} ${o.coin}`),
    KV(o.side === 'buy' ? 'Not above' : 'Not below', many(o.limitPrice)),
  ];
  const deskId = () => group.deskId,
    chain = () => person.wallet.chainId;

  /** Where this wallet stands with this group. The service says it; only the trading key and an unclear order lie in this browser. */
  function stageOf() {
    // Somebody who left may still have the fee to end, also without an invitation in the address.
    if (!me?.memberOf && me?.approvalStillToSign?.kind === 'withdraw') return 'end';
    if (!group) return person.wallet ? 'nothing' : 'who';
    if (me?.memberOf?.deskId !== deskId()) return 'join';
    if (me.needsDeposit) return 'fund';
    if (me.termsToAccept) return 'terms';
    if (me.approvalNeeded || me.approvalStillToSign) return 'sign';
    if (!hasTradingKey()) return 'key';
    // One that went out, or may have, stands here until its end was read. Only then there is another Buy: see last-order.js.
    const open = last().unclear();
    if (open) {
      const ended = order?.id === open.id && !inDoubt(order) ? order : last().see(me.orders);
      if (!ended || inDoubt(ended)) return 'doubt';
      order = ended;
    }
    return order ? 'done' : 'order';
  }
  /** What this wallet is in. A wallet of this browser signs in by itself. */
  async function whoIs(deskId) {
    const read = async () => ((await back('member', deskId)) ? api('GET', '/v1/me') : null);
    const mine = await read().catch((e) => (e.code === 'session.required' ? read() : Promise.reject(e)));
    if (!mine) return null;
    isIn(mine.memberOf?.deskId ?? null);
    // In practice this group has a member of its own beside the one who is in another group.
    const elsewhere = deskId && mine.memberOf && mine.memberOf.deskId !== deskId;
    return elsewhere && isPractice() && !person.wallet.own ? read() : mine;
  }
  async function load() {
    const turn = shows;
    let invite = null,
      no = null;
    if (state.invite)
      try {
        invite = await api('GET', `/v1/invites/${encodeURIComponent(state.invite)}`);
      } catch (e) {
        // Without any answer nothing is known, and what stands here stays.
        if (!e.code) throw e;
        no = e.message;
      }
    if (turn !== shows) throw new Error('');
    const mine = await whoIs(invite?.deskId ?? null);
    if (turn !== shows) throw new Error('');
    if (mine?.address !== me?.address) order = null;
    me = mine;
    trouble = no;
    // Somebody who is in the group trades on the terms they said yes to, not on the newest ones.
    group = me?.memberOf && (!invite || me.memberOf.deskId === invite.deskId) ? me.memberOf : invite;
    state.group = group?.deskId ?? null;
    if (group) showing(group);
    stage = stageOf();
  }
  /** Reads how everything stands. If nobody answers, an order that went out, or may have, is shown from what is known here. */
  const again = async () => {
    const turn = shows;
    try {
      await load();
    } catch (e) {
      if (turn !== shows) return;
      if (!person.wallet || !me || !(order || last().unclear())) throw e;
      stage = stageOf();
    }
    render();
  };
  /** They have read how the last one ended, and go on. */
  const next = () => {
    if (order) last().told(order);
    order = null;
    void again().catch(() => {});
  };

  const orderOf = () => orderFor(ordered);
  /** Always a fresh approval: one that Hyperliquid has seen once can never be used again. */
  const agree = async (version) => {
    const { approval } = await api('POST', `/v1/desks/${deskId()}/members/me/split`, { splitVersion: version, walletChainId: chain() });
    if (approval) await signApproval(approval, short);
  };
  /** Nothing has happened before they said yes here. */
  const askToLeave = async () => {
    const answer = await Sheet({
      title: `Leave ${group.name}?`,
      raw: `You leave at once and no longer trade through this group. Then your wallet asks for one signature, which ends the fee at ${exchange()} too.`,
      yes: 'Leave',
      no: 'Stay',
    });
    if (answer === 'yes') await leave();
  };
  const leave = async () => {
    const { approval } = await api('POST', `/v1/desks/${me?.memberOf?.deskId ?? me.approvalStillToSign.deskId}/members/me/leave`, {
      walletChainId: chain(),
    });
    let says = approval ? null : 'You left. No fee was allowed yet, so there is nothing else to end.';
    try {
      if (!approval) return;
      const { heldMaximumFeePercent: held } = await signApproval(approval, short);
      says = `You left, and the fee is ended: ${exchange()} now holds a maximum of ${held} for you.`;
    } finally {
      order = null;
      // Whoever allowed the fee for an earlier address of INTAFACED as well has that one to end too.
      await again().finally(
        () => says && toast(stage === 'end' ? 'You left. You also allowed an earlier address, so one signature is left.' : says),
      );
    }
  };

  /** What is asked of them now, in one pane. */
  function step() {
    const box = h('div'),
      err = h('div'),
      t = group?.terms,
      at = { join: 0, fund: 0, sign: 0, key: 1 }[stage] ?? 2;
    const Way = h(
      'div.way-of',
      null,
      ['Join and fee', 'Trading key', 'First trade'].map((w, i) =>
        h(`span${i < at || stage === 'done' ? '.done' : i === at ? '.on' : ''}`, null, w),
      ),
    );
    const say = (title, beside, ...kids) => put(box, Pane('', title, beside, h('div.body', null, ...kids)));
    const signedIn = () =>
      h(
        'p.small',
        { style: 'margin-top:11px' },
        `Signed in with ${short(person.wallet.address)}. `,
        h(
          'button.text',
          {
            type: 'button',
            onclick: async () => {
              await signOut();
              order = null;
              void again().catch(() => {});
            },
          },
          'Sign out',
        ),
      );
    const Lead = () =>
      h(
        'p.small',
        { style: 'margin-top:11px' },
        'Or lead a group yourself: ',
        h('button.text', { type: 'button', onclick: toTheName }, 'make a link'),
        '.',
      );
    if (stage === 'who')
      say(
        'Your trades, and your invitation',
        null,
        h('p.says', null, trouble ?? 'Open the link your leader sent you, and the invitation stands here.'),
        // Nobody has a wallet here yet, and the invitation makes one.
        isPractice() && !lyingHere('member') && !hasBrowserWallet() ? Lead() : [Enter('Sign in', 'member', again, err), Lead()],
      );
    if (stage === 'nothing')
      say(
        'Open your leader’s link',
        null,
        h('p.says', null, trouble ?? 'You’re in no group yet. Open the link your leader sent you, and the invitation stands here.'),
        Lead(),
        signedIn(),
      );
    if (stage === 'join')
      say(
        `Join ${group.name}`,
        null,
        Way,
        h('p.says', null, 'You sign with your own wallet. Nothing is paid until you trade.'),
        h('p.told', null, Told(group)),
        Enter(
          'Join and approve the fee',
          'member',
          async () => {
            me = await api('GET', '/v1/me');
            if (me.memberOf?.deskId === deskId()) return again();
            const { approval } = await api('POST', `/v1/desks/${deskId()}/members`, {
              inviteCode: state.invite,
              splitVersion: group.splitVersion,
              walletChainId: chain(),
              ...(state.post ? { trade: state.post } : {}),
            });
            // Joined. A signature that is refused now is still to do, and the page says so.
            try {
              if (approval) await signApproval(approval, short);
            } catch (e) {
              if (e.message) toast(e.message);
            }
            await again();
          },
          err,
        ),
        h(
          'p.small',
          { style: 'margin-top:11px' },
          isPractice()
            ? 'An exchange on our own computer plays Hyperliquid here, so you can try all of it.'
            : 'As long as this is a beta, the money isn’t real. You can join before you have any.',
        ),
      );
    if (stage === 'fund') {
      say(
        'You’re in. Now the money to trade with',
        null,
        Way,
        h(
          'p.says',
          null,
          'Your wallet has nothing at Hyperliquid yet, and the fee can only be allowed once it has. As long as this is a beta, the money isn’t real: ask whoever let you in to send some to your wallet.',
        ),
        h('p.told', null, h('code', null, person.wallet.address)),
        Act(
          'It’s there, go on',
          async () => {
            await load();
            if (stage === 'fund') throw new Error('Hyperliquid doesn’t show anything in this wallet yet. It can take a minute.');
            if (stage === 'sign') await agree(group.splitVersion);
            await again();
          },
          err,
        ),
        err,
        h(
          'p.small',
          { style: 'margin-top:11px' },
          'Hyperliquid gives some away on ',
          h('a', { href: 'https://app.hyperliquid-testnet.xyz/drip', target: '_blank', rel: 'noreferrer' }, 'its own page'),
          ', but only to a wallet that has paid real money in there before.',
        ),
        Leave(),
      );
    }
    if (stage === 'sign')
      say(
        'One signature is left',
        null,
        Way,
        h(
          'p.says',
          null,
          `You joined, and ${exchange()} doesn’t hold the fee you agreed to. No order goes out before you allow at most ${t.maximumFeePercent}.`,
        ),
        Act(
          'Sign the fee approval',
          async () => {
            await agree(group.splitVersion);
            await again();
          },
          err,
        ),
        err,
        Leave(),
      );
    if (stage === 'end')
      say(
        'One signature is left',
        null,
        h(
          'p.says',
          null,
          `You left the group. This one ends the fee at ${exchange()} too. Until then nothing is charged, because the fee only comes with an order from this page.`,
        ),
        Act('End the fee', leave, err),
        err,
        signedIn(),
      );
    if (stage === 'terms') {
      const new_ = me.termsToAccept.terms,
        who = (x) => x.recipients.map((q) => KV(h('code', { title: q.address }, short(q.address)), q.sharePercent));
      say(
        'Your leader changed who is paid',
        null,
        h(
          'p.says',
          null,
          new_.feePercent === t.feePercent
            ? `What you pay stays the same, ${new_.feePercent}. No order goes out until you say yes.`
            : `Your app fee changes from ${t.feePercent} to ${new_.feePercent}. No order goes out until you say yes.`,
        ),
        h('p.small', null, 'You said yes to'),
        who(t),
        h('p.small', { style: 'margin-top:8px' }, 'Now it is'),
        who(new_),
        h('div', { style: 'height:12px' }),
        Act(
          'Say yes to the new terms',
          async () => {
            await agree(me.termsToAccept.version);
            await again();
          },
          err,
        ),
        err,
        Leave(),
      );
    }
    if (stage === 'key')
      say(
        'A key that can only trade',
        null,
        Way,
        h(
          'p.says',
          null,
          'It’s made in this browser and stays in it. Your wallet allows it once. It can trade for you and cannot withdraw.',
        ),
        Act(
          'Make the trading key',
          async () => {
            await makeTradingKey();
            await again();
          },
          err,
        ),
        err,
        Leave(),
      );
    if (stage === 'doubt') {
      const pending = last().unclear(),
        known = order?.id === pending.id ? order : last().see(me.orders),
        // The service has it, and nobody has sent it on: the line broke before the order itself went through.
        isHere = known?.state === 'prepared',
        odd = known?.contradiction ?? null;
      say(
        isHere ? 'It never went out' : 'Sent, and not answered yet',
        null,
        Way,
        h(
          'p.says',
          null,
          isHere
            ? 'The line broke before your order was through, so nothing was traded. Send this same order now, or leave it: about a minute after you made it, it’s void by itself.'
            : 'The line broke, or the exchange is slow. What became of it is looked up again every few seconds and then stands here. There is no other Buy until then, so nothing is bought twice.',
        ),
        pending.id && pending.id === others ? h('p.says', null, OTHERS) : null,
        Who(pending.order),
        known && !isHere ? KV('It is', STATE_WORDS[known.state]) : null,
        known?.knownFrom ? KV('It can be said from', clock(known.knownFrom, true)) : null,
        known?.notice && !odd ? h('p.small', null, known.notice) : null,
        odd ? h('p.no', null, odd) : null,
        Act(
          isHere ? 'Send it now' : 'Look now',
          async () => {
            order = await last().ask();
            await again();
          },
          err,
          isHere ? '.main-do' : '.press.quiet',
        ),
        odd
          ? Press('Place another one anyway', () => {
              last().letGo(pending.key);
              order = null;
              void again().catch(() => {});
            })
          : null,
        err,
      );
      const turn = waits;
      setTimeout(async () => {
        if (turn !== waits || state.room !== 'member') return;
        try {
          if (pending.id) order = await api('GET', `/v1/orders/${pending.id}`);
          if (turn === waits) await again();
        } catch {
          if (turn === waits) render();
        }
      }, 4_000);
    }
    if (stage === 'order') {
      const out = h('div', { style: 'margin-bottom:12px' }),
        usd = h('input', {
          value: many(ordered.usd),
          inputmode: 'decimal',
          'aria-label': 'Amount in dollars',
          oninput: () => {
            ordered.usd = /^\d*\.?\d*/
              .exec(usd.value.replace(/[^\d.]/g, ''))[0]
              .replace(/^\./, '0.')
              .replace(/\.$/, '');
            show();
          },
        }),
        sides = h('div');
      /** The order as it stands on the screen: the press sends this one and no other. */
      let shown = null,
        isSending = false;
      const show = () => {
        if (isSending) return;
        const o = (shown = orderOf());
        if (!o) {
          put(out, h('p.small', null, 'Reading the price…'));
          put(send, ordered.side === 'buy' ? 'Buy' : 'Sell');
          return;
        }
        const v = D.mul(D.of(priceOf(o.coin)), D.of(o.size)),
          // Cut where the exchange cuts, so what is read before the press is what the receipt says at the same price.
          fee = D.trim((v * BigInt(Math.round(Number(t.feePercent.slice(0, -1)) * 1000))) / 100_000n, 6),
          L = (fee * BigInt(t.recipients.reduce((a, x) => a + x.share, 0))) / 100_000n;
        put(
          out,
          KV('Size', `${o.size} ${o.coin}`),
          KV(o.side === 'buy' ? 'Not above' : 'Not below', many(o.limitPrice)),
          KV(`${exchange(true)}’s fee, about`, exact(D.trim((v * 45n) / 100_000n, 6))),
          KV(`App fee, ${t.feePercent}`, exact(fee)),
          KV('of it to your leader', exact(L)),
        );
        put(send, `${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.size} ${o.coin}`);
      };
      const lens = Lens(
        [
          ['buy', 'Buy'],
          ['sell', 'Sell'],
        ],
        ordered.side,
        (v) => {
          ordered.side = v;
          show();
        },
        'Side',
      );
      lens.dataset.sides = '1';
      lens.choose(ordered.side);
      sides.append(lens);
      const send = Act(
        'Buy',
        async () => {
          if (!shown) throw new Error('The price isn’t here yet. Try again in a moment.');
          if (D.of(ordered.usd || '0') === 0n) throw new Error('Say first for how many dollars.');
          if (D.mul(D.of(shown.limitPrice), D.of(shown.size)) < D.of(LEAST))
            throw new Error(`The exchange takes orders from $${LEAST} on. Put in a little more.`);
          isSending = true;
          put(send, 'Sent, waiting for the exchange');
          try {
            // One that may have left is in `last`, and then it is asked about, whatever stands here: see last-order.js.
            order = await last().place(shown);
            straight = last().boughtNothing() ? null : (order?.id ?? null);
            others = last().boughtNothing() ? (order?.id ?? null) : null;
          } catch (e) {
            if (last().boughtNothing()) others = last().unclear()?.id ?? null;
            isSending = false;
            show();
            if (/does not exist/i.test(e.message)) forgetTradingKey();
            if (last().unclear()) {
              await again();
              return;
            }
            throw e;
          }
          await again();
        },
        err,
      );
      const had = me.orders.some((o) => o.fills.length);
      say(
        had ? 'Your next trade' : 'Your first trade',
        short(person.wallet.address),
        had ? null : Way,
        h(
          'div.ord',
          null,
          sides,
          Lens(
            ['BTC', 'ETH', 'SOL', 'HYPE'].map((c) => [c, c]),
            ordered.coin,
            (v) => {
              ordered.coin = v;
              render();
            },
            'Market',
          ),
          h('div.field.tall', null, '$', usd),
          h(
            'div.chips',
            null,
            ['250', '500', '1000', '2000'].map((v) =>
              Press(`$${many(v)}`, () => {
                ordered.usd = v;
                usd.value = many(v);
                show();
              }),
            ),
          ),
        ),
        out,
        send,
        err,
        Leave(),
      );
      show();
      box.show = show;
    }
    if (stage === 'done' && !order.fills.length) {
      const o = order,
        // An order that ended may have traded in part, and its trades can be listed minutes later.
        inPart = !['open', 'filled'].includes(o.state) && D.of(o.filledSize) > 0n,
        waitsThere = inPart || ['open', 'filled'].includes(o.state);
      say(
        o.state === 'open'
          ? 'Placed, and it waits'
          : o.state === 'filled'
            ? 'Filled, its trades come in'
            : inPart
              ? 'Filled in part, its trades come in'
              : 'This one was not filled',
        null,
        Way,
        o.id === others ? h('p.says', null, OTHERS) : null,
        h(
          'p.says',
          null,
          inPart && !/different order/.test(o.venueSays ?? '')
            ? `${o.side === 'buy' ? 'Bought' : 'Sold'} ${o.filledSize} of ${o.size} ${o.coin}. The rest found nobody at your price, and it has ended.`
            : (said(o.venueSays) ?? (waitsThere ? `${exchange(true)} took it.` : 'Nothing was traded.')),
        ),
        Who(o),
        KV('Number at the exchange', o.venueOrderId ?? '–'),
        o.contradiction ? h('p.no', null, o.contradiction) : o.notice ? h('p.told', null, o.notice) : null,
        waitsThere
          ? null
          : h(
              'div',
              { style: 'margin-top:9px' },
              Press('Back to the order', () => {
                if (/does not exist/i.test(o.venueSays ?? '')) forgetTradingKey();
                next();
              }),
            ),
      );
      const turn = waits;
      if (waitsThere)
        setTimeout(async () => {
          if (turn !== waits || state.room !== 'member') return;
          try {
            order = await api('GET', `/v1/orders/${o.id}`);
            await again();
          } catch {
            if (turn === waits) render();
          }
        }, 3_000);
    }
    if (stage === 'done' && order.fills.length) {
      const o = order;
      say(
        `${o.side === 'buy' ? 'Bought' : 'Sold'} ${o.filledSize} ${o.coin}`,
        clock(o.fills[0].at, true),
        me.orders.length > 1 ? null : Way,
        o.id === straight
          ? null
          : h(
              'p.says',
              null,
              o.id === others
                ? OTHERS
                : 'The answer to your press got lost on its way. This is what became of it: it went through once, and nothing else was ordered.',
            ),
        KV('Price', priceAt(o)),
        KV(`${exchange(true)}’s fee`, exact(o.venueFee)),
        KV('App fee', exact(o.appFee)),
        o.feeAsAgreed === false ? h('p.no', null, 'That isn’t the fee you agreed to. Your leader’s statement names it too.') : null,
        h(
          'div.tube',
          { style: 'margin:9px 0 6px' },
          o.paid.map((p) => h(p.role === 'intafaced' ? 'i.three' : 'i.two', { style: `flex-grow:${Number(p.amount) * 1000}` })),
        ),
        o.paid.map((p) => KV(p.role === 'intafaced' ? 'to INTAFACED' : 'to your leader', exact(p.amount))),
        h('p.small', { style: 'margin:7px 0 12px' }, `${exchange(true)} paid both inside this trade.`),
        // Where one person plays both sides, the next thing they want to see is what arrived over there.
        isPractice() && lyingHere('leader', o.deskId)
          ? h(
              'div.acts',
              null,
              Press('Another trade', next),
              Press('See it on the leader’s side', () => go('group'), '.main-do'),
            )
          : h('div', { style: 'display:flex;gap:6px' }, Press('Another trade', next)),
        Leave(),
      );
    }
    return box;
    function Leave() {
      return h(
        'p.small',
        { style: 'margin-top:13px' },
        h(
          'button.text',
          {
            type: 'button',
            onclick: async () => {
              try {
                await askToLeave();
              } catch (e) {
                if (e?.message) toast(e.message);
              }
            },
          },
          `Leave ${group.name}`,
        ),
        '. ',
        h(
          'button.text',
          {
            type: 'button',
            onclick: async () => {
              await signOut();
              order = null;
              void again().catch(() => {});
            },
          },
          'Sign out',
        ),
        '.',
      );
    }
  }

  /** One price, or the average of several trades. */
  const priceAt = (o) => {
    const all = new Set(o.fills.map((f) => f.price));
    return all.size === 1 ? many(o.fills[0].price) : `about ${many(D.say(D.trim(D.per(worth(o), D.of(o.filledSize)), 4)))}`;
  };
  const worth = (o) => o.fills.reduce((a, f) => a + D.mul(D.of(f.price), D.of(f.size)), 0n);
  /** Everything about their own trades, and who was paid from each. It stands only here: the leader's side has no such list. */
  const Yours = () => {
    const list = me.orders.filter((o) => o.fills.length),
      of = (o, role) => o.paid.filter((p) => p.role === role).reduce((a, p) => a + D.of(p.amount), 0n),
      sum = (f) => list.reduce((a, o) => a + f(o), 0n);
    const head = h(
      'div.head-row',
      null,
      h('span.y-at', null, 'when'),
      h('span.name', { style: 'padding-left:28px;color:inherit' }, 'your trade'),
      h('span.n.y-price', null, 'price'),
      h('span.n.y-worth', null, 'worth'),
      h('span.n.y-venue', null, `${exchange(true)}’s fee`),
      h('span.n.y-app', null, 'app fee'),
      h('span.n.y-led', null, 'your leader got'),
      h('span.n.y-nr', null, 'number there'),
    );
    const row = (o) => {
      const f = o.fills[0],
        rest = o.fills.length - 1;
      return h(
        'div.item',
        null,
        h('span.y-at', null, h('small', null, day(f.at)), clock(f.at)),
        Coin(o.coin),
        h(
          'span.name',
          null,
          h(`span.${o.side === 'buy' ? 'long' : 'short'}`, null, o.side === 'buy' ? 'Bought' : 'Sold'),
          ` ${many(o.filledSize)} ${o.coin}`,
          h('small.phone-only', null, `${day(f.at)} ${clock(f.at)}, ${priceAt(o)}`),
        ),
        h('span.n.y-price', null, priceAt(o)),
        h('span.n.y-worth', null, cash(worth(o), 0)),
        h('span.n.y-venue', null, exact(o.venueFee, 6)),
        h('span.n.y-app', null, exact(o.appFee, 6)),
        h('span.n.y-led', null, exact(D.say(of(o, 'recipient')), 7)),
        h('span.n.y-nr', { title: o.fills.map((x) => x.tradeId).join(', ') }, rest ? `${f.tradeId} +${rest}` : f.tradeId),
      );
    };
    return Pane(
      '.yours',
      'Your trades, and who was paid from each',
      h('span.dim.not-phone', null, `${Leader(group)} doesn’t see this list`),
      list.length ? head : null,
      h(
        'div.list',
        null,
        list.length
          ? list.map(row)
          : h(
              'div.empty',
              null,
              h('b', null, 'Your first trade stands here.'),
              h('span', null, 'With its price, its fees and what your leader got from it.'),
            ),
      ),
      AllOf(),
      list.length
        ? h(
            'p.still',
            null,
            h(
              'span',
              null,
              `${me.orders.length === 20 ? 'The trades of your last 20 orders' : list.length === 1 ? 'One trade' : `${list.length} trades`}: `,
              h(
                'b',
                null,
                exact(
                  sum((o) => D.of(o.appFee)),
                  6,
                ),
              ),
              ` in app fee. ${exchange(true)} paid `,
              h(
                'b',
                null,
                exact(
                  sum((o) => of(o, 'recipient')),
                  7,
                ),
              ),
              ' of it to your leader and ',
              h(
                'b',
                null,
                exact(
                  sum((o) => of(o, 'intafaced')),
                  7,
                ),
              ),
              ` to INTAFACED, inside ${list.length === 1 ? 'the trade' : 'each trade'}.`,
            ),
          )
        : null,
    );
  };

  function render() {
    off?.();
    off = null;
    waits += 1;
    const box = step(),
      coin = stage === 'done' ? order.coin : ordered.coin,
      f0 = stage === 'done' ? (order.fills[0] ?? null) : null;
    el.className = `member for-real-money at-${stage}`;
    const chart = h('div.shared-chart'),
      price = h('b'),
      drawIt = draws(chart, (w, y) => {
        const list = candlesOf(coin);
        return list
          ? candles({
              list,
              price: Number(priceOf(coin) ?? list.at(-1).c),
              lines: f0 ? [{ v: Number(f0.price), word: order.side === 'buy' ? 'You bought' : 'You sold', kind: 'entry' }] : [],
            })(w, y)
          : T(0, 9, 'Reading the last 20 hours…');
      });
    const reach_ = Object.entries(NAMES).map(([c, name]) => {
        const b = h('span.n');
        b.of = c;
        return h(
          `button.item.row${c === coin ? '.on' : ''}`,
          {
            type: 'button',
            onclick: () => {
              ordered.coin = c;
              if (stage === 'done') next();
              else render();
            },
          },
          Coin(c),
          h('span.name', null, name, h('small', null, c)),
          b,
        );
      }),
      prices = reach_.map((x) => x.lastChild);
    const every = () => {
      put(price, priceOf(coin) === null ? '–' : many(priceOf(coin)));
      drawIt();
      for (const b of prices) put(b, priceOf(b.of) === null ? '–' : many(priceOf(b.of)));
      // The size and the limit follow the price, so what is pressed is what is read.
      box.show?.();
    };
    const market = h(
      'section.pane.market',
      { 'data-pane': '' },
      h(
        'div.shared-head',
        null,
        Coin(coin, 26),
        h('div', null, h('h1', null, NAMES[coin] ?? coin), h('p.dim', null, 'the last 20 hours')),
        h('div.shared-now', null, price),
      ),
      chart,
    );
    off = onPrice(every);
    void candlesFor(coin);
    every();
    const reaches = Pane(
      '.reaches',
      'What this link reaches',
      'gold and shares: your broker',
      h('div.list', { style: 'padding:0 8px 9px' }, reach_),
    );
    if (!group) put(el, market, h('div.steps', null, box, reaches));
    else
      put(
        el,
        market,
        me?.memberOf?.deskId === deskId() && ['order', 'done', 'doubt'].includes(stage) ? Yours() : null,
        h(
          'section.pane.invite',
          { 'data-pane': '' },
          h(
            'div.i-in',
            null,
            h(
              'div',
              null,
              h('p.dim', null, stage === 'join' ? 'You’re invited to' : stage === 'end' ? 'You left' : 'You trade with'),
              h('h1', null, group.name),
              By(),
              Whose(),
            ),
            h('div', null, Costs(group.terms)),
          ),
        ),
        Full(group.terms),
        h('div.steps', null, box, May(stage !== 'join'), reaches),
      );
    watchPanes();
    if (stage !== 'done') return;
    // An answer that came straight to the press is read here. One that was in doubt stays until they go on.
    if (order.id === straight) last().told(order);
    if (order.fills.length) store.set(`bought.${order.deskId}`, Date.parse(order.fills.at(-1).at));
  }
  async function show(o = {}) {
    shows += 1;
    if (o.code) {
      state.invite = o.code;
      state.post = null;
    }
    const turn = shows;
    try {
      await load();
    } catch (e) {
      if (turn !== shows) return;
      trouble = e.message;
      group = null;
      stage = person.wallet ? 'nothing' : 'who';
    }
    lines(null);
    render();
  }
  return {
    el,
    show,
    leave: () => {
      off?.();
      off = null;
      waits += 1;
      shows += 1;
    },
  };
}
