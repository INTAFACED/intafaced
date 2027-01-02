/** Every drawing tool, in the order of the menu. */
import { box } from './box.ts';
import { brush } from './brush.ts';
import { channel } from './channel.ts';
import { dates } from './dates.ts';
import { extended } from './extended.ts';
import { extension } from './extension.ts';
import { fib } from './fib.ts';
import { hray } from './hray.ts';
import { level } from './level.ts';
import { line } from './line.ts';
import { measure } from './measure.ts';
import { pitchfork } from './pitchfork.ts';
import { long, short } from './plan.ts';
import { prices } from './prices.ts';
import { profile } from './profile.ts';
import { ray } from './ray.ts';
import { text } from './text.ts';
import { vertical } from './vertical.ts';
import { vwap } from './vwap.ts';

export const TOOLS = [
  line,
  ray,
  extended,
  level,
  hray,
  vertical,
  channel,
  pitchfork,
  brush,
  box,
  fib,
  extension,
  text,
  measure,
  prices,
  dates,
  profile,
  vwap,
  long,
  short,
] as const;
