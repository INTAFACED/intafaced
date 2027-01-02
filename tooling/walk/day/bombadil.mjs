// Each night Bombadil uses the desk in ways nobody would think of (tooling/bombadil/rules.ts says what must hold). One row for each weather, one part for
// each rule, as in the rest of the day. Of what is wrong near money it says only that it is there: whoever repairs it plays the same again for themselves (tell.mjs).
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { counts } from '../../bombadil/before.mjs';
import { examplesIn, keep, replays } from '../../bombadil/compare.mjs';
import { hunt, playExample, sealed, startsAfter } from '../../bombadil/hunt.mjs';
import { MONEY, PHONE, TWO } from '../../bombadil/play.mjs';
import { RULES } from '../../bombadil/tested.mjs';
import * as kit from '../kit.mjs';

const minutes = Number(process.env.BOMBADIL_MINUTES ?? 8);
// Before a change goes in, one machine plays one row and somebody waits for it (bombadil-play.yml).
const only = process.env.BOMBADIL_ROW;
// Where the games of a change lie, while main is played in its place. What they met is played here first, and then main has games of its own.
const ofChange = process.env.BOMBADIL_EXAMPLES;
// What the last night reached (tell.mjs), when this one could read it.
const starts = startsAfter(JSON.parse(process.env.BOMBADIL_LAST || 'null'));
const row =
  (mood, size = null) =>
  async ({ part, print }) => {
    const folder = `${size?.size ? 'phone-' : ''}${mood.replace(' ', '-')}`;
    const into = path.join(process.env.RUNNER_TEMP, 'hunt', folder);
    if (ofChange) {
      const examples = examplesIn(path.join(ofChange, folder), counts);
      const ends = Date.now() + 6 * 60_000;
      const left = () => (ends - Date.now()) / 60_000;
      const replay = (example) => playExample({ kit, how: { mood, ...size }, minutes: Math.min(2, left()), example });
      print(`${examples.length} met by the change, played again here`);
      keep(into, await replays(examples, replay, () => left() > 0.7));
    }
    const found = await hunt({ kit, into, minutes, within: only ? minutes + 3 : minutes + 20, mood, print, starts, ...size });
    mkdirSync(kit.here.out, { recursive: true });
    // What anybody may read, for tell.mjs: the whole of a fault on the screen, and of one near money only that it is there.
    // What the exchange held at that moment (`seen`) stays out of both kinds: it also says what the judge thought of the orders.
    const open = found.faults.filter((one) => !one.private).map(({ seen: _ours, example: _presses, names: _all, ...one }) => one);
    for (const one of open)
      for (const name of one.pictures) copyFileSync(path.join(into, name), path.join(kit.here.out, `${folder}-${name}`));
    const ours = found.faults.some((one) => one.private) ? [{ private: true }] : [];
    // The whole of it, for us alone: `bombadil.mjs night <run>` opens it on the Linux box. Playing the same again may never show it a second time.
    if (ours.length)
      sealed(into, path.join(kit.here.out, `${folder}.sealed`), path.join(import.meta.dirname, '../../bombadil/night.pub.pem'));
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

const rows = {
  Desk: row('all'),
  'Phone in fair weather': row('fair', PHONE),
  Phone: row('all', PHONE),
  'Money rooms': row('money', MONEY),
  'Money on the phone': row('money', { ...MONEY, ...PHONE }),
  'Two people': row('two people', TWO),
  'Two people on the phone': row('two people', { ...PHONE, ...TWO }),
};
if (only && !rows[only]) throw new Error(`no row is called ${only}`);
export default only ? { [only]: rows[only] } : rows;
