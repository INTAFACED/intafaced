import a from './a.mjs';
import z from './z.mjs';
import q from './q.mjs';
// Noticed by neither version when the first checker tried them.
const never =
  'D08 D09 F01 F02 F14 F28 F29 F30 F31 F33 F34 F35 H02 H06 H07 H15 H19 H28 H36 H38 J07 M05 R02 S01 S04 S05 S08 S09 S13 S14 S19 S21 S24 S25 S29 S32 S38 S47 S48 S50 S56 V02 V03 V04 X02 X03 X04 X05 X07 X08'.split(
    ' ',
  );
// The update round was rewritten in #16536: the same mistakes, in today's words.
const now = {
  H18: [
    [
      "if (failed.state === 'up' || held || !good || good === next) return failed;",
      "if (failed.state !== 'refused' || held || !good || good === next) return failed;",
    ],
  ],
  H40: [['moveNow(paths, { updatedAt: prev.updatedAt, asked, now: now() })', 'moveNow(paths, { updatedAt: null, asked, now: now() })']],
  // #16529 changed how main picks its walks; J09 is now the walk of getting back into an account left out.
  J02: [['return id === null || listed.has(id) || ALSO_RUN.has(id);', 'return listed.has(id) || ALSO_RUN.has(id);']],
  J09: [['return id === null || listed.has(id) || ALSO_RUN.has(id);', 'return id === null || listed.has(id);']],
  Z04: [['const warm = serves && !moves;', 'const warm = false;']],
};
export default [...a.filter((m) => !never.includes(m.id)), ...z, ...q].map((m) => ({ ...m, edits: now[m.id] ?? m.edits }));
