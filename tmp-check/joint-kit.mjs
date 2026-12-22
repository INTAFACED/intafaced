import b from './b.mjs';
import { scripts } from './n.mjs';
// Noticed by neither version, or judged harmless in the verdict on #16487.
const out =
  'B01 B03 B05 B06 B07 B102 B103 B108 B12 B120 B122 B123 B127 B128 B13 B14 B15 B16 B17 B20 B21 B22 B23 B24 B25 B26 B27 B29 B35 B36 B40 B41 B43 B44 B45 B46 B47 B48 B54 B55 B56 B58 B60 B62 B65 B66 B67 B69 B70 B81 B82 B83 B94 B95 B99 B02 B04 B08 B09 B28 B61 B71 B72 B42 B50 B51 B52 B76 B77 B91 B92 B106 B109 B111 B113 B79 B80 B87 B89 B93 N06'.split(
    ' ',
  );
export default [...b, ...scripts].filter((m) => !out.includes(m.id));
