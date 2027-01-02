// The way of somebody new who comes through a leader's link, on a phone: `const j = await t.journey(print)`, then `j.signUp()` and so on. Each
// part presses what a person presses and takes pictures on the way.
import { leader } from './index.mjs';

const { mailedCode, wait } = await import('../kit.mjs');

export function journey(t, print) {
  const began = performance.now();
  const say = (...said) => print(`${Math.round((performance.now() - began) / 1000)} s`, ...said);
  const still = async (name) => {
    await wait(1200);
    return t.snap(name);
  };
  return {
    say,
    still,
    async invited() {
      let led = null;
      // On a busy machine the partner desks come up last.
      for (let i = 0; !led; i++)
        led = await leader().catch((e) => {
          if (i === 12) throw e;
          return wait(5000);
        });
      const { desk, name } = led;
      await t.go(`/join/${desk.inviteCode}`);
      await t.there('Create an account to join');
      say('the link opens:', name, await still('01-invite'));
      return desk;
    },
    async signUp() {
      await t.tap('Create an account to join');
      // A phone that has just started can lose the first touch: it hears the finger and makes no press of it.
      await t.there('Email', { box: true }).catch(() => say('the first touch was lost') ?? t.tap('Create an account to join'));
      await t.type('Email', t.who.email);
      say('the mail address:', await still('02-email'));
      await t.tap('Send code');
      const code = await mailedCode(t.who.email, 'signup-code');
      await t.there('6-digit code', { box: true });
      say('the code is asked for:', await still('03-code'));
      // The field has the keyboard already, or the person has to touch it first.
      if ((await t.native.keyboard?.()) === false) {
        say('NO KEYBOARD: the code box waits without one');
        await t.type('6-digit code', code);
      } else await t.keys(code);
      await t.type('Full legal name', 'TEST Walk Person');
      await t.type('Birth date · DDMMYYYY', '01051990');
      for (const list of ['Nationality', 'Country of residence'])
        for (let go = 1; go <= 3; go++) {
          await t.tap(list, { box: true });
          await wait(900);
          if (list === 'Nationality') t.snap('04-list');
          await t.native.pick('Germany');
          await wait(900);
          const { value } = await t.see(list, { box: true });
          if (value === 'DE') break;
          say(`${list} says "${value}" after the list, once more`);
        }
      await t.tap('No');
      await t.tap('Choose a password');
      await t.type('Choose a password', t.who.password);
      say('about you:', await still('05-about'));
      await t.tap('Create account');
      await t.there(/^Join /, { most: 60_000 });
      say('they have an account:', await still('06-account'));
      // iOS asks over the page whether to keep the password.
      const keeps = t.kind === 'iphone' ? (await t.native.says(9000)).match(/Save Password[^]{0,300}/)?.[0] : null;
      if (keeps) {
        say('iOS asks:', keeps);
        await t.native.tap('Not Now');
      }
    },
    async join() {
      await t.tap(/^Join /);
      await t.says('You’re in', 40_000);
      say('joined:', await still('07-joined'));
    },
    /** Holds what sends and waits until the exchange has it. */
    async holds(name, ms = 1500) {
      await t.there(/^Hold to/, { most: 30_000 });
      t.snap(`${name}-before`);
      await t.js(() => window.__heard && (window.__heard.length = 0));
      const one = await t.hold(/^Hold to/, ms);
      await wait(2500);
      say(`held "${one.name}":`, t.snap(name), 'selected:', JSON.stringify(await t.js(() => String(getSelection()))));
      return (await t.heard()).filter((x) => !/focusin|resize/.test(x)).join(' / ');
    },
    async order(risk = '100') {
      await t.tap('Trade Bitcoin');
      await wait(1500);
      await t.type('Risk', risk);
      say('the risk, with the keyboard up:', await still('08-risk'));
      await t.tap('Review');
      await t.there('Allow trading', { most: 20_000 });
      say('the review:', await still('09-review'));
      await t.tap('Allow trading');
      say(await this.holds('10-order'));
      say((await t.text()).slice(-500));
    },
    /** An alert, from the page that says the order stands. */
    async alert(price = '60000') {
      await t.tap('Set price alert');
      await t.type('When it reaches $', price);
      say('the alert, with the keyboard up:', await still('11-alert'));
      await t.tap('Save alert');
      await t.says('Alert set');
      say('the alert:', await still('12-alert-set'), (await t.text()).split('Alert set').pop().slice(0, 300));
      await t.tap('Done');
      await wait(1000);
      await t.tap('Close this page');
    },
    /** Put away for a while and opened again. */
    async away(ms = 20_000) {
      await t.away();
      await wait(ms);
      t.snap('13-away');
      await t.back();
      await wait(3000);
      say('opened again:', t.snap('14-back'), (await t.text()).slice(0, 250));
    },
    /** From Home: the row is pulled aside, then the press, the review and the hold. */
    async closes(what, name) {
      await t.go('/home');
      await t.says('Open positions', 40_000);
      // A row that still shows the last visit has no quick actions yet.
      for (const end = performance.now() + 120_000; !(await t.see(what)).there && performance.now() < end;) await wait(500);
      await wait(1500);
      // What is read later can move the row a little, so the finger may need a second go, as anybody's does.
      for (let go = 1; go <= 3; go++) {
        const { at, view } = await t.there(/^BTC ?1×/);
        const y = (at.y - view.top) / view.height;
        await t.swipe([0.75, y], [0.25, y], 300);
        await wait(900);
        if ((await t.see(what)).free) break;
        say('the row did not come aside', go, t.snap(`${name}-row-${go}`), JSON.stringify((await t.heard()).slice(-6)));
      }
      say(what, 'on the row:', await still(`${name}-row`));
      await t.tap(what);
      say(await this.holds(name));
      // Whoever leaves the page while it still says this takes the order back before it is out.
      for (const end = performance.now() + 120_000; ; await wait(500)) {
        if (!(await t.see(/^(Sending|Checking)…/)).there) break;
        if (performance.now() > end) throw new Error(`${what}: no answer in two minutes, ${t.snap(`${name}-no-answer`)}`);
      }
      await wait(1500);
      say((await t.text()).slice(-450), t.snap(`${name}-answer`));
    },
    async money() {
      await t.go('/money');
      await wait(3500);
      say('Money:', t.snap('19-money'), (await t.text()).slice(0, 400));
    },
    async whole() {
      await this.invited();
      await this.signUp();
      await this.join();
      await this.order();
      await this.alert();
      await this.away();
      await this.closes('Half', '15-half');
      await this.closes('Close', '17-close');
      await this.money();
    },
  };
}
