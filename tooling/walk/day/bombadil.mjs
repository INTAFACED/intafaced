// Each night Bombadil uses the desk in ways nobody would think of (tooling/bombadil/rules.ts says what must hold). One row for each weather, one part for
// each rule, as in the rest of the day. Of what is wrong near money it says only that it is there: whoever repairs it plays the same again for themselves (tell.mjs).
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { hunt, startsAfter } from '../../bombadil/hunt.mjs';
import { MONEY, PHONE, TWO } from '../../bombadil/play.mjs';
import { RULES } from '../../bombadil/tested.mjs';
import * as kit from '../kit.mjs';

const minutes = Number(process.env.BOMBADIL_MINUTES ?? 8);
// What the last night reached (tell.mjs), when its workflow could read it.
const last = process.env.BOMBADIL_LAST ?? '';
const starts = startsAfter(existsSync(last) ? JSON.parse(readFileSync(last, 'utf8')) : null);
const row =
  (mood, size = null) =>
  async ({ part, print }) => {
    const folder = `${size?.size ? 'phone-' : ''}${mood.replace(' ', '-')}`;
    const into = path.join(process.env.RUNNER_TEMP, 'hunt', folder);
    const found = await hunt({ kit, into, minutes, within: minutes + 20, mood, print, starts, ...size });
    mkdirSync(kit.here.out, { recursive: true });
    // What anybody may read, for tell.mjs: the whole of a fault on the screen, and of one near money only that it is there.
    // What the exchange held at that moment (`seen`) stays out of both kinds: it also says what the judge thought of the orders.
    const open = found.faults.filter((one) => !one.private).map(({ seen: _ours, ...one }) => one);
    for (const one of open)
      for (const name of one.pictures) copyFileSync(path.join(into, name), path.join(kit.here.out, `${folder}-${name}`));
    const ours = found.faults.some((one) => one.private) ? [{ private: true }] : [];
    writeFileSync(
      path.join(kit.here.out, `found-${folder}.json`),
      JSON.stringify({
        mood,
        phone: size?.size !== undefined,
        states: found.states,
        tested: found.tested,
        situations: found.situations,
        faults: [...open, ...ours],
      }),
    );
    print(
      `${mood}: ${found.states} steps, orders ${JSON.stringify(found.orders)}, transfers ${JSON.stringify(found.transfers)}, tested ${JSON.stringify(found.tested)}`,
    );
    await part('What is near money', () => {
      if (ours.length) throw new Error('something is wrong: how it goes is not for a public page');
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
  'Two people': row('two people', TWO),
  'Two people on the phone': row('two people', { ...PHONE, ...TWO }),
};
