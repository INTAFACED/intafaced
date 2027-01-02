/** Every drawing tool, in the order of the menu. */
import { arrow } from './arrow.ts';
import { box } from './box.ts';
import { brush } from './brush.ts';
import { callout } from './callout.ts';
import { channel } from './channel.ts';
import { dates } from './dates.ts';
import { ellipse } from './ellipse.ts';
import { extended } from './extended.ts';
import { extension } from './extension.ts';
import { fib } from './fib.ts';
import { hray } from './hray.ts';
import { info } from './info.ts';
import { level } from './level.ts';
import { line } from './line.ts';
import { measure } from './measure.ts';
import { path } from './path.ts';
import { pitchfork } from './pitchfork.ts';
import { long, short } from './plan.ts';
import { prices } from './prices.ts';
import { profile } from './profile.ts';
import { ray } from './ray.ts';
import { regression } from './regression.ts';
import { text } from './text.ts';
import { triangle } from './triangle.ts';
import { vertical } from './vertical.ts';
import { vwap } from './vwap.ts';
import { correction, impulse, xabcd } from './waves.ts';

export const TOOLS = [
  line,
  ray,
  extended,
  info,
  arrow,
  level,
  hray,
  vertical,
  channel,
  regression,
  pitchfork,
  path,
  brush,
  box,
  ellipse,
  triangle,
  fib,
  extension,
  text,
  callout,
  impulse,
  correction,
  xabcd,
  measure,
  prices,
  dates,
  profile,
  vwap,
  long,
  short,
] as const;
