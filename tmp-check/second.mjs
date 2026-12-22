import b from './b.mjs';
import { scripts } from './n.mjs';
const lost =
  'B02 B04 B08 B09 B28 B37 B38 B39 B42 B49 B50 B51 B52 B61 B71 B72 B74 B76 B77 B78 B79 B80 B85 B86 B87 B88 B89 B91 B92 B93 B105 B106 B107 B109 B110 B111 B113'.split(
    ' ',
  );
export default [...b.filter((m) => lost.includes(m.id)), ...scripts];
