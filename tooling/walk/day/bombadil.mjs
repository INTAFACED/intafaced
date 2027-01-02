// Each night Bombadil uses the desk in ways nobody would think of (tooling/bombadil/rules.ts says what must hold). One row for each weather, one part for
// each rule, as in the rest of the day. What is wrong near money is only named here: its steps lie sealed beside it (tooling/ci/sealed.sh), for us alone.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { hunt, sealed } from '../../bombadil/hunt.mjs';
import { RULES } from '../../bombadil/tested.mjs';
import * as kit from '../kit.mjs';

const minutes = Number(process.env.BOMBADIL_MINUTES ?? 8);
const row =
  (mood) =>
  async ({ part, print }) => {
    const folder = mood.replace(' ', '-');
    const into = path.join(process.env.RUNNER_TEMP, 'hunt', folder);
    const found = await hunt({ kit, into, minutes, shrinkFor: 4, mood, print });
    mkdirSync(kit.here.out, { recursive: true });
    if (found.faults.length) sealed(into, path.join(kit.here.out, `bombadil-${folder}.sealed`));
    print(`${mood}: ${found.states} steps, orders ${JSON.stringify(found.orders)}, tested ${JSON.stringify(found.tested)}`);
    for (const [rule, { is, private: ours }] of Object.entries(RULES)) {
      const fault = found.faults.find((one) => one.rule === rule);
      await part(is, () => {
        if (fault) throw new Error(ours ? 'how it goes lies sealed beside this, for us alone' : [fault.says, ...fault.steps].join(' / ').slice(0, 1500));
        return found.untested.includes(rule) ? 'nothing this rule judges came up, so it says nothing' : undefined;
      });
    }
  };

export default { 'Fair weather': row('fair'), Storm: row('storm'), 'Two devices': row('two devices') };
