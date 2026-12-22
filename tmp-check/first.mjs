import a from './a.mjs';
import z from './z.mjs';
const lost = 'F36 H16 H21 H40 L03 M07 RF01 S26 S30 S31 S36 S37 S39 S40 S41 S42 S52 S55 T03 X01 X06'.split(' ');
export default [...a.filter((m) => lost.includes(m.id)), ...z];
