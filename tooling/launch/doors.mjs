// The two computers of one day and the founders' keys: two laptops, the trade's computer and the link's, each with a network of its own on this machine,
// joined by real ssh. Every line that is typed is the one in the written steps.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { ROOT, pause, run } from './stack.mjs';

const sh = (line) => run('bash', ['-c', line], { allow: true, quiet: true });
const must = (line) => {
  const done = sh(line);
  if (!done.ok) throw new Error(`${line}\n${done.text}`);
  return done.text;
};
const TRADE = '10.77.0.9';
const LINK = '10.77.0.1';
const PROMPT = /\$ $/;
const ROOTS = /# $/;

/** A window on somebody's computer. What is typed goes through a real terminal. */
class Window {
  constructor(who) {
    this.who = who;
    this.text = '';
    this.at = 0;
    this.child = spawn(
      'ip',
      ['netns', 'exec', who, 'sudo', '-u', `${who}_mac`, '-H', 'script', '-qefc', 'bash --norc --noprofile', '/dev/null'],
      {
        cwd: '/tmp',
        env: { ...process.env, TERM: 'dumb' },
      },
    );
    for (const out of [this.child.stdout, this.child.stderr])
      out.on('data', (d) => (this.text += stripVTControlCharacters(String(d)).replaceAll('\r', '')));
    this.over = new Promise((done) => this.child.on('exit', done));
  }
  type(line) {
    this.at = this.text.length;
    this.child.stdin.write(`${line}\n`);
  }
  get now() {
    return this.text.slice(this.at);
  }
  async see(what, seconds = 30) {
    for (let i = 0; i < seconds * 5; i += 1) {
      if (what.test(this.now)) return this.now;
      await pause(200);
    }
    throw new Error(`${this.who}'s window never showed ${what}:\n${this.now.slice(-1500)}`);
  }
  async close() {
    this.child.stdin.end();
    this.child.kill('SIGHUP');
    sh(`pkill -u ${this.who}_mac ssh`);
    await Promise.race([this.over, pause(3000)]);
  }
}

function build() {
  must('command -v sshd >/dev/null || (apt-get update -q && apt-get install -yq openssh-server) > /root/sshd.log 2>&1');
  must('ip link add br77 type bridge && ip addr add 10.77.0.1/24 dev br77 && ip link set br77 up');
  must('iptables -I FORWARD -s 10.77.0.0/24 -d 10.77.0.0/24 -j ACCEPT');
  for (const [name, ip] of [
    ['nino', '10.77.0.2'],
    ['phantom', '10.77.0.3'],
    ['trade', TRADE],
  ]) {
    must(
      `ip netns add ${name} && ip link add v-${name} type veth peer name eth0 netns ${name} && ip link set v-${name} master br77 up && ip -n ${name} addr add ${ip}/24 dev eth0 && ip -n ${name} link set eth0 up && ip -n ${name} link set lo up`,
    );
    if (name !== 'trade') must(`mkdir -p /srv/laptops && useradd -m -d /srv/laptops/${name} -s /bin/bash ${name}_mac`);
  }
  // The rented computers, as Amazon gives them: one user, no password, keys only. Each has a list of keys of its own.
  must(
    "id ubuntu >/dev/null 2>&1 || useradd -m -s /bin/bash ubuntu; echo 'ubuntu ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/ubuntu; mkdir -p /run/sshd; ssh-keygen -A",
  );
  must(
    'install -d -m 700 -o ubuntu -g ubuntu /home/ubuntu/.ssh; install -m 600 -o ubuntu -g ubuntu /dev/null /home/ubuntu/.ssh/authorized_keys',
  );
  const keysOnly = '-o PasswordAuthentication=no -o KbdInteractiveAuthentication=no -o UsePAM=yes';
  sh('systemctl stop ssh ssh.socket');
  must(`$(command -v sshd) -E /root/sshd-link.log -o LogLevel=DEBUG1 ${keysOnly} -o ListenAddress=${LINK} -o PidFile=/run/sshd-link.pid`);
  must(`ip netns exec trade $(command -v sshd) ${keysOnly} -o PidFile=/run/sshd-trade.pid`);
  for (const who of ['nino', 'phantom']) {
    writeFileSync(`/root/chrome-${who}`, `#!/bin/bash\nexec ip netns exec ${who} google-chrome "$@"\n`, { mode: 0o755 });
  }
}

const DAY = `ssh -L 4611:127.0.0.1:4611 ubuntu@${LINK}`;
const enters = async (c, w, line, good = /ubuntu@[\s\S]*\$ $/) => {
  w.type(line);
  const asked = await w.see(new RegExp(`yes/no|${good.source}|Permission denied`), 40);
  if (/yes\/no/.test(asked)) {
    c.say(`${w.who} is asked first: ${asked.replace(/\s+/g, ' ').slice(0, 260)}`);
    w.type('yes');
    await w.see(new RegExp(`${good.source}|Permission denied`), 40);
  }
  return w.now;
};

/** Days before: both keys. It needs nothing of the platform, so it runs first and says early what is wrong. */
async function keysFirst(c) {
  build();
  // ---- days before: both keys
  const first = async (who) => {
    const w = new Window(who);
    await w.see(PROMPT);
    w.type('cat ~/.ssh/id_ed25519.pub');
    await w.see(/No such file[\s\S]*\$ $/);
    w.type('ssh-keygen -t ed25519');
    await w.see(/Enter file/);
    for (const next of [/passphrase/i, /again/i, /\$ $/]) {
      w.type('');
      await w.see(next);
    }
    w.type('cat ~/.ssh/id_ed25519.pub');
    const line = /ssh-ed25519 \S+[^\n]*/.exec(await w.see(/ssh-ed25519 \S+[\s\S]*\$ $/))[0];
    return { w, line };
  };
  const nino = await first('nino');
  const phantom = await first('phantom');
  c.ok(nino.line !== phantom.line, 'each makes a key with Enter three times, and reads its public line');
  writeFileSync('/home/ubuntu/.ssh/authorized_keys', `${nino.line}\n`); // what Amazon does with the renter's line
  c.ok(/Permission denied/.test(await enters(c, phantom.w, DAY)), 'without their key on it Phantom reads “Permission denied”');
  const his = await enters(c, nino.w, DAY);
  if (/Permission denied/.test(his)) c.say(his);
  c.ok(!/Permission denied/.test(his), 'Nino, who rented it, signs in and sees a line that ends in $');
  nino.w.type(`echo '${phantom.line}' >> ~/.ssh/authorized_keys`);
  await nino.w.see(PROMPT);
  c.ok(
    !/Permission denied/.test(await enters(c, phantom.w, DAY)),
    'Nino adds Phantom’s line, and Phantom signs in from their own computer',
  );
  await nino.w.close();
  await phantom.w.close();
}

export async function doors(c, ten) {
  // The trade's computer builds the same version. Here it is taken out of the image that the link's computer has built already.
  must(
    'id=$(docker create intafaced/app:dev) && docker cp $id:/app /root/trade-app > /dev/null && docker rm $id > /dev/null && install -d /srv/lock',
  );
  const values = Object.fromEntries(
    readFileSync('/root/values', 'utf8')
      .trim()
      .split('\n')
      .map((l) => l.split('=')),
  );
  const sign = (name) => readFileSync(`${c.BOXES}/${name}.sh`, 'utf8').trim();
  const browserOf = async (who) =>
    c.chromium.launch({
      executablePath: `/root/chrome-${who}`,
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
      env: { ...process.env, HOME: c.home },
    });
  const laptops = { nino: await browserOf('nino'), phantom: await browserOf('phantom') };

  // ---- the day: the trade's windows first, both with their two doors, and its text signed there
  const trade = {};
  for (const who of ['nino', 'phantom']) {
    const w = (trade[who] = new Window(who));
    await w.see(PROMPT);
    await enters(c, w, `ssh -L 4610:127.0.0.1:4610 -L 4611:127.0.0.1:4611 ubuntu@${TRADE}`);
    w.type('sudo -i');
    await w.see(ROOTS);
  }
  const SIGN = 'node /root/trade-app/packages/real-money-lock/dist/sign.js --file /srv/lock/release.json';
  const signs = async (w, line, done) => {
    w.type(line);
    const url = /http:\/\/127\.0\.0\.1:4611\/\S+/.exec(await w.see(/http:\/\/127\.0\.0\.1:4611\/\S+\s/, 60))[0];
    const { ctx, page, read } = await c.signer(laptops[w.who], w.who);
    const came = await page.goto(url, { timeout: 15_000 }).then(
      () => true,
      (err) => (c.say(`${w.who}’s page: ${err.message.split('\n')[0]}`), false),
    );
    if (came) {
      for (let i = 0; i < 100 && !done.test(w.now); i += 1) {
        await page
          .locator('#go:visible')
          .click({ timeout: 500 })
          .catch(() => {});
        await pause(300);
      }
    }
    await c.shot(page, `door-${w.who}`);
    await ctx.close();
    return { came, shown: read(), text: w.now };
  };
  const ends = '$(date -u -d "24 hours" +%Y-%m-%dT%H:%M:%SZ)';
  const t1 = await signs(
    trade.nino,
    `${SIGN} --founder ${values.NINO} --commit ${values.COMMIT} --accounts ${values.PAID} --allows trade --largest 32 --day 32 --ends ${ends}`,
    /signed once/,
  );
  const t2 = await signs(trade.phantom, `${SIGN} --founder ${values.PHANTOM}`, /both have signed/);
  c.ok(
    t1.came && /both have signed/.test(t2.text),
    `the trade’s text is signed on the trade’s computer: ${t1.shown.split('\n').length} lines`,
  );

  // The trade's text never opens the link.
  const file = `${ROOT}/.real-money/release.json`;
  must(`install -d -o 1000 ${ROOT}/.real-money`);
  copyFileSync('/srv/lock/release.json', file);
  {
    const payer = await c.open(ten);
    await c.until(payer, /real money aren.t open here/i, { press: c.PAY, seconds: 60, what: 'the refusal with the trade’s text' });
    c.ok(payer.wallet.sends.length === 0, 'the trade’s text lies on the link’s computer, and the link stays shut');
    await payer.ctx.close();
  }
  rmSync(file);
  trade.nino.type('rm -f /srv/lock/release.json; ls /srv/lock');
  await trade.nino.see(ROOTS);
  c.ok(!existsSync('/srv/lock/release.json'), 'the trade’s lock is shut, and both leave its window open');

  // ---- the link, with the trade's window still open: the mistake that the steps name
  const link = {};
  const comes = async (who) => {
    const w = (link[who] = new Window(who));
    await w.see(PROMPT);
    const said = await enters(c, w, DAY);
    w.type('sudo -i');
    await w.see(ROOTS);
    return said;
  };
  const wrong = await comes('nino');
  c.ok(
    /Address already in use/.test(wrong),
    `with the trade’s window open Nino reads: ${/[^\n]*Address already in use[^\n]*/.exec(wrong)?.[0]}`,
  );
  const dead = await signs(link.nino, sign('sign-first'), /signed once/);
  c.ok(!dead.came && dead.shown === '', 'the page to sign on stays dead, and nothing is signed');
  link.nino.child.stdin.write('\x03');
  await link.nino.see(ROOTS);
  c.ok(!existsSync(file), 'Ctrl+C leaves no signed text behind');
  await link.nino.close();
  await trade.nino.close();
  c.ok(!/Address already in use/.test(await comes('nino')), 'both windows closed: the ssh line opens the door again');
  const one = await signs(link.nino, sign('sign-first'), /signed once/);
  c.ok(one.came && /signed once/.test(one.text), `Nino signs the link’s text through it: ${one.shown.split('\n').length} lines`);

  c.ok(/Address already in use/.test(await comes('phantom')), 'Phantom’s own window of the trade does the same to Phantom');
  const deadToo = await signs(link.phantom, sign('sign-second'), /both have signed/);
  c.ok(!deadToo.came, 'and Phantom’s page stays dead as well');
  link.phantom.child.stdin.write('\x03');
  await link.phantom.see(ROOTS);
  await link.phantom.close();
  await trade.phantom.close();
  await comes('phantom');
  const two = await signs(link.phantom, sign('sign-second'), /both have signed/);
  c.ok(
    /both have signed/.test(two.text) && two.shown === one.shown,
    'Phantom closes both, comes again and signs the same words: both have signed',
  );

  const payer = await c.open(ten);
  await c.until(payer, /^\s*(Received|Paid)\s*$/m, { press: c.PAY, seconds: 90, what: '“Received”' });
  c.ok((await c.moves(c.at.payer, c.at.paid)).join() === '10', 'and $10 goes through, once');
  for (const one of Object.values(laptops)) await one.close();
  await link.nino.close();
  await link.phantom.close();
}

if (process.argv[2] === 'keys') {
  const say = (words) => console.log(`■ ${words}`);
  const ok = (is, words) => {
    if (!is) throw new Error(`NOT SO: ${words}`);
    say(`0 s  ok  ${words}`);
  };
  await keysFirst({ say, ok }).catch((err) => {
    console.log(
      `✖ ${err.stack}\n${sh('tail -60 /root/sshd-link.log; ls -lan /home /home/ubuntu /home/ubuntu/.ssh; getent passwd ubuntu').text}`,
    );
    process.exit(1);
  });
  process.exit();
}
