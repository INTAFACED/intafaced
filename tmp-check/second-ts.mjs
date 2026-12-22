import c from './c.mjs';
import { app } from './n.mjs';
const own = 'C17 C20 C22'.split(' ');
export default [...c.filter((m) => own.includes(m.id)), app[3], ...c.filter((m) => m.id < 'C13'), ...app.slice(0, 3)];
