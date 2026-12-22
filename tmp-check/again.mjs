import stack from './joint-stack.mjs';
import kit from './joint-kit.mjs';
// Lost in run 51176987094, where beta-round.test.mjs failed before any mistake and so couldn't speak.
const again =
  'B57 B68 H10 H11 H12 H13 H14 H16 H17 H18 H20 H22 H29 H30 H37 H40 M07 Q01 Q02 Q03 Q04 Q10 Z03 Z04 Z05 Z06 Z07 Z08 Z09 Z10 Z12 Z19 Z20 Z24'.split(
    ' ',
  );
export default [...stack, ...kit].filter((m) => again.includes(m.id));
