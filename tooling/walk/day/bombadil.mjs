// Each night Bombadil uses the desk in ways nobody would think of (tooling/bombadil/rules.ts says what must hold). One row for each weather, one part for
// each rule, as in the rest of the day. What is wrong near money is only named here: its steps lie sealed beside it (tooling/ci/sealed.sh), for us alone.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { hunt, sealed } from '../../bombadil/hunt.mjs';
import { MONEY, PHONE } from '../../bombadil/play.mjs';
import { RULES } from '../../bombadil/tested.mjs';
import * as kit from '../kit.mjs';

const minutes = Number(process.env.BOMBADIL_MINUTES ?? 8);
const row =
  (mood, size = null) =>
  async ({ part, print }) => {
    const folder = `${size?.size ? 'phone-' : ''}${mood.replace(' ', '-')}`;
    const into = path.join(process.env.RUNNER_TEMP, 'hunt', folder);
    const found = await hunt({ kit, into, minutes, within: minutes + 20, mood, print, ...size });
    mkdirSync(kit.here.out, { recursive: true });
    if (found.faults.length) sealed(into, path.join(kit.here.out, `bombadil-${folder}.sealed`));
    // What anybody may read, for tell.mjs: the whole of a fault on the screen, and of one near money only that it is there.
    // What the exchange held at that moment (`seen`) stays sealed with both kinds: it also says what the judge thought of the orders.
    const open = found.faults.filter((one) => !one.private).map(({ seen: _sealed, ...one }) => one);
    for (const one of open)
      for (const name of one.pictures) copyFileSync(path.join(into, name), path.join(kit.here.out, `${folder}-${name}`));
    const ours = found.faults.some((one) => one.private) ? [{ private: true }] : [];
    writeFileSync(
      path.join(kit.here.out, `found-${folder}.json`),
      JSON.stringify({ mood, states: found.states, tested: found.tested, faults: [...open, ...ours] }),
    );
    print(`${mood}: ${found.states} steps, orders ${JSON.stringify(found.orders)}, tested ${JSON.stringify(found.tested)}`);
    await part('What is near money', () => {
      if (ours.length) throw new Error('something is wrong: how it goes lies sealed beside this, for us alone');
    });
    for (const [rule, { is, private: hidden }] of Object.entries(RULES)) {
      const fault = open.find((one) => one.rule === rule);
      await part(is, () => {
        if (fault) throw new Error([fault.says, ...fault.steps].join(' / ').slice(0, 1500));
        if (found.untested.includes(rule)) return 'nothing this rule judges came up, so it says nothing';
        return hidden ? 'its answer stands above, for all that are near money together' : undefined;
      });
    }
  };

export default {
  'Fair weather': row('fair'),
  Storm: row('storm'),
  'Two devices': row('two devices'),
  Phone: row('all', PHONE),
  'Money rooms': row('money', MONEY),
};
