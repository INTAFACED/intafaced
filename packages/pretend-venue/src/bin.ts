import { PretendVenue } from './venue.js';
import { MIXES, type MixName } from './faults.js';

/** The pretend venue as a process of its own: node dist/bin.js [port] [mix] [seed]. It prints its address and is steered over /control. */
const [port = '0', mix = 'calm', seed = '1'] = process.argv.slice(2);
const isMix = (name: string): name is MixName => Object.hasOwn(MIXES, name);
if (!isMix(mix)) throw new Error(`there is no mix "${mix}"; there are ${Object.keys(MIXES).join(', ')}`);
const venue = new PretendVenue({ mix, seed: Number(seed) });
process.stdout.write(`pretend-venue ready ${await venue.listen(Number(port))}\n`);
