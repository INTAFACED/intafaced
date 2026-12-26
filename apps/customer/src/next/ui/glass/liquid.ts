/**
 * The material. One dark liquid lies behind everything, in the tone that is set (tone.ts), and every pane is glass that really bends it:
 * at its edge the light is refracted as by a rounded lens, further in it is frosted so that small letters stay sharp on it.
 * All of it is drawn in one canvas under the page, so Chrome and Safari show the same.
 */
import { isApple } from '../../base/keys.ts';
import { away, onAway } from '../../base/windows.ts';

export interface Pane {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  /** How dark the glass is, 0 to 1. */ dark: number;
  /** Its own colour and how much of it. */ tint: readonly [number, number, number, number];
  /** How far it floats above the liquid. */ lift: number;
  /** How wide its rounded edge is, in px. */ edge: number;
  /** 0 to 1: comes and goes. */ on: number;
}
export interface Tint {
  streams: readonly (readonly [number, number, number, number])[];
  ink: readonly number[];
  base: readonly number[];
  fill: readonly number[];
  rim: readonly number[];
}
/** A tone as the graphics chip takes it. */
export function packTint(l: Tint, to: Float32Array): void {
  const all = l.streams,
    sum = all.reduce((n, x) => n + x[3], 0) || 1;
  let up = 0;
  for (let i = 0; i < 6; i++) {
    const x = all[Math.min(i, all.length - 1)]!;
    to.set([x[0], x[1], x[2]], i * 3);
    if (i < all.length) up += x[3] / sum;
    to[18 + i] = i < all.length ? up : 9;
  }
  to.set(l.ink, 24);
  to.set(l.base, 27);
  to.set(l.fill, 30);
  to.set(l.rim, 33);
}
/** One step from one tone to the next. False when it has arrived. */
export function blend(is: Float32Array, to: Float32Array, ms: number): boolean {
  let far = 0;
  for (let i = 0; i < 36; i++) far = Math.max(far, Math.abs(to[i]! - is[i]!));
  if (!far) return false;
  if (far < 0.002) {
    is.set(to);
    return true;
  }
  const f = 1 - Math.exp(-Math.min(60, ms) / 130);
  for (let i = 0; i < 36; i++) is[i]! += (to[i]! - is[i]!) * f;
  return true;
}

const QUAD = `#version 300 es
in vec2 a; out vec2 uv; void main(){ uv=a*.5+.5; gl_Position=vec4(a,0.,1.); }`;

/** The liquid: slow folds, lit like dark silk by one wide window. Never bright: letters stand in front of it. */
const FLOW = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform vec2 size; uniform float t; uniform vec3 hue[6]; uniform float upto[6]; uniform float calm; uniform vec3 ink,base;
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;} vec2 mod289(vec2 x){return x-floor(x*(1./289.))*289.;} vec3 permute(vec3 x){return mod289(((x*34.)+1.)*x);}
float sn(vec2 v){ const vec4 C=vec4(.211324865405187,.366025403784439,-.577350269189626,.024390243902439); vec2 i=floor(v+dot(v,C.yy)),x0=v-i+dot(i,C.xx); vec2 i1=(x0.x>x0.y)?vec2(1.,0.):vec2(0.,1.); vec4 x12=x0.xyxy+C.xxzz; x12.xy-=i1; i=mod289(i);
  vec3 p=permute(permute(i.y+vec3(0.,i1.y,1.))+i.x+vec3(0.,i1.x,1.)); vec3 m=max(.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.); m=m*m; m=m*m; vec3 x=2.*fract(p*C.www)-1.,h=abs(x)-.5,ox=floor(x+.5),a0=x-ox; m*=1.79284291400159-.85373472095314*(a0*a0+h*h);
  vec3 g; g.x=a0.x*x0.x+h.x*x0.y; g.yz=a0.yz*x12.xz+h.yz*x12.yw; return 130.*dot(m,g); }
vec2 bend(vec2 p){ p+=.42*vec2(sn(p*.55+vec2(t,3.)),sn(p*.55+vec2(7.,-t))); p+=.16*vec2(sn(p*1.3+vec2(-t*1.3,11.)),sn(p*1.3+vec2(4.,t))); return p; }
float high(vec2 p){ vec2 q=bend(p); float a=sn(q*.62+vec2(.3*t,0.)); return sin(a*4.2+q.x*1.5-q.y*2.3+t*.6)*.5+a*.35; }
vec3 of(float u){ vec3 c=hue[0]; for(int i=1;i<6;i++) c=mix(c,hue[i],smoothstep(upto[i-1]-.09,upto[i-1]+.09,u)); return c; }
void main(){
  vec2 p=(uv-.5)*vec2(size.x/size.y,1.)*2.1; float e=.012; float h=high(p),hx=high(p+vec2(e,0.))-h,hy=high(p+vec2(0.,e))-h;
  vec3 n=normalize(vec3(-hx/e*.34,-hy/e*.34,1.)); vec3 l=normalize(vec3(-.45,.75,.62)); vec3 r=reflect(vec3(0.,0.,-1.),n);
  float body=smoothstep(-.1,1.15,dot(n,l)); float sheen=pow(max(dot(r,l),0.),7.); float back=pow(max(dot(n,normalize(vec3(.8,-.5,.35))),0.),3.);
  float u=clamp(.5+.62*sn(bend(p*.55+5.)*.5+vec2(0.,t*.4)),0.,1.); vec3 c=of(u);
  float shade=smoothstep(-1.05,.9,h); float glint=pow(max(dot(r,normalize(vec3(-.3,.85,.45))),0.),26.);
  vec3 col=base+mix(ink,c*.55,.22)*(.16+1.05*body*shade)+c*sheen*.62*shade*(1.-.72*calm)+mix(c,vec3(1.),.6)*glint*.16*shade*(1.-.8*calm)+mix(c,ink,.4)*back*.10;
  vec2 v=uv-.5; col*=1.-.42*dot(v,v)*2.; col*=mix(1.,.8,calm);
  o=vec4(col,1.);
}`;
const SOFT = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D s; uniform vec2 step;
void main(){ vec3 c=texture(s,uv).rgb*.1964; float w[5]=float[](.1747,.1210,.0650,.0270,.0141); for(int i=0;i<5;i++){ vec2 d=step*(float(i)*1.6+1.3); c+=(texture(s,uv+d).rgb+texture(s,uv-d).rgb)*w[i]; } o=vec4(c,1.); }`;
/** `far`: how far it has come from the picture before (0) to the next one (1). */
const GROUND = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D s,s2; uniform float grain,far;
float rnd(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
void main(){ vec3 c=mix(texture(s,uv).rgb,texture(s2,uv).rgb,far); o=vec4(c+(rnd(gl_FragCoord.xy)-.5)*grain,1.); }`;

const PANE_V = `#version 300 es
in vec2 a; in vec4 box; in vec4 tint; in vec4 how; in float on; uniform vec2 screen; out vec2 p; flat out vec4 b; flat out vec4 c; flat out vec4 h; flat out float s; out vec2 at;
void main(){ float m=how.z*2.6+4.; vec2 half_=box.zw*.5; p=a*(half_+m); vec2 q=box.xy+half_+p; at=q; b=box; c=tint; h=how; s=on; gl_Position=vec4(q.x/screen.x*2.-1.,1.-q.y/screen.y*2.,0.,1.); }`;
/** how: radius, darkness, lift, edge */
const PANE_F = `#version 300 es
precision highp float; in vec2 p; in vec2 at; flat in vec4 b; flat in vec4 c; flat in vec4 h; flat in float s; out vec4 o;
uniform sampler2D clear,clear2,frost,frost2; uniform vec2 screen; uniform vec2 lamp; uniform float k,far; uniform vec3 fill,rimc; uniform bool cssRim;
const float N=2.5;
// Only a corner is round: everywhere else the distance is the plain one.
float sd(vec2 q,vec2 e,float r){ q=abs(q)-e+r; if(min(q.x,q.y)<=0.) return max(q.x,q.y)-r; return pow(pow(q.x,N)+pow(q.y,N),1./N)-r; }
float rnd(vec2 q){ return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453); }
// A bright fold that passes under a pane shines through it, but never turns the whole pane pale: every pane lies equally dark.
vec3 even(vec3 q){ float m=max(q.r,max(q.g,q.b)); return m>.07?q*((.07+(m-.07)*.42)/m):q; }
vec3 see(sampler2D t,sampler2D t2,vec2 q){ q=vec2(q.x/screen.x,1.-q.y/screen.y); return mix(textureLod(t,q,0.).rgb,textureLod(t2,q,0.).rgb,far); }
void main(){
  vec2 e=b.zw*.5; float r=min(h.x,min(e.x,e.y)); float d=sd(p,e,r);
  // Further in than its edge a pane is only frosted: nothing bends there and no rim is lit. That is most of it, so it is said first.
  if(-d>=h.w&&-d>2.4*k){ vec3 col=mix(mix(even(see(frost,frost2,at)*1.15),fill,h.y),c.rgb,c.a); col+=(1.-smoothstep(0.,e.y*2.,p.y+e.y))*.012; col+=(rnd(gl_FragCoord.xy)-.5)*.010; o=vec4(col*s,s); return; }
  float in_=smoothstep(.55*k,-.55*k,d);
  float off=max(sd(p-vec2(0.,h.z*.42),e,r),0.); float shade=h.z>0.?.50*exp(-off*off/(h.z*h.z*.9))*(1.-in_):0.;
  if(in_<=0.){ o=vec4(0.,0.,0.,shade*s); return; }
  vec2 g=vec2(sd(p+vec2(.6,0.),e,r)-sd(p-vec2(.6,0.),e,r),sd(p+vec2(0.,.6),e,r)-sd(p-vec2(0.,.6),e,r)); g/=max(length(g),1e-4);
  float u=clamp(-d/h.w,0.,1.),bev=1.-u; float push=pow(bev,2.4)*h.w*3.1;
  vec2 q=at-g*push;
  vec3 sharp=vec3(see(clear,clear2,at-g*push*.93).r,see(clear,clear2,q).g,see(clear,clear2,at-g*push*1.08).b); sharp.b=max(sharp.b,sharp.g*.64); sharp.r=min(sharp.r,sharp.b*.8); /* light that is taken apart runs from the tone's own green to blue, never through yellow */ vec3 soft=see(frost,frost2,q);
  vec3 col=mix(sharp*1.35,even(soft*1.15),smoothstep(.0,.9,u));
  float dark=h.y*(1.-.45*pow(bev,1.6)); col=mix(col,fill,dark); col=mix(col,c.rgb,c.a);
  // Light falls from above, a little towards the pointer. The rim catches it there, and once more on the far side, as a real edge does.
  vec2 l=normalize(vec2(-.42,-.90)+(lamp-(at/screen))*vec2(.55,.35)); float face=dot(g,l);
  float rim=cssRim?0.:smoothstep(1.55*k,.15*k,abs(-d-.75*k)); float lit=.10+.80*pow(max(face,0.),2.2)+.34*pow(max(-face,0.),3.);
  vec3 edge=mix(rimc,c.rgb*1.15,min(1.,c.a*5.)); col+=rim*lit*edge*.62; col+=pow(bev,2.2)*c.rgb*c.a*1.5; col+=pow(bev,3.2)*(.055*max(face,0.)+.028*max(-face,0.))*vec3(.85,.93,1.);
  col+=(1.-smoothstep(0.,e.y*2.,p.y+e.y))*.012; col+=(rnd(gl_FragCoord.xy)-.5)*.010;
  float a=in_+shade*(1.-in_); o=vec4(col*in_*s,a*s);
}`;

/** The liquid is worked out this often, in ms, and what is shown lies between two of those pictures. A thin fold moves two or three px in that time: further apart it would be seen twice. */
const APART = 100;
/** The liquid is slow, so 24 pictures a second are enough; the light that follows the hand takes 30. */
const LIGHT = 31;
/** In ms: when nobody has touched anything for that long the liquid slows to a stand, so softly that nobody sees it stop. The first movement lets it flow on. */
const ALONE = 60_000,
  LULL = 5000;
const HANDS = ['pointerdown', 'wheel', 'keydown', 'focus'] as const;
/** What it draws when one picture takes the graphics chip too long: fewer points first, then fewer pictures, then no light that follows the hand. The last one stands still and is drawn again only when something on it changes. */
export const STEPS = [
  { sharp: 1, every: 41, light: true },
  { sharp: 0.75, every: 41, light: true },
  { sharp: 0.6, every: 62, light: true },
  { sharp: 0.5, every: 100, light: false },
  { sharp: 0.5, every: Infinity, light: false },
] as const;
const SOFTWARE_GPU = /SwiftShader|llvmpipe|Software|Basic Render/i;
interface RendererContext {
  readonly RENDERER: number;
  getExtension(name: string): unknown;
  getParameter(pname: number): unknown;
}
/** Whether the WebGL context renders on the CPU instead of a graphics chip. */
export function isSoftwareGpu(gl: RendererContext): boolean {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const unmasked =
    info && typeof info === 'object' && 'UNMASKED_RENDERER_WEBGL' in info && typeof info.UNMASKED_RENDERER_WEBGL === 'number'
      ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
      : null;
  const renderer = unmasked || gl.getParameter(gl.RENDERER);
  return typeof renderer === 'string' && SOFTWARE_GPU.test(renderer);
}
/** How long (in ms) the loop sleeps between checks when nothing is moving. */
export function sleepFor({
  rests,
  flows,
  over,
  busy,
  now,
  every,
  elapsed,
  wakesOnBusy = flows,
}: {
  rests: boolean;
  flows: boolean;
  over: number;
  busy: number;
  now: number;
  every: number;
  elapsed: number;
  wakesOnBusy?: boolean;
}): number {
  if (rests) return !over && wakesOnBusy && busy > now ? Math.max(1, Math.min(1000, busy - now + 1)) : 1000;
  return flows ? Math.max(0, every - 6 - elapsed) : 1000;
}
/** No more points than this to one px of the page: the liquid and its glass are soft, and the letters above them are drawn by the browser. */
const FINE = 1.5;
/** In ms: longer than this and it steps down, shorter than that for a while and it tries the step above again. */
const SLOW = 12,
  QUICK = 4;
/** In ms: a machine without a graphics chip draws by itself, and a picture that takes this long leaves it no time for the page. Twice in a row and the liquid stands still at once. */
const STUCK = 120;
type Name = 'flow' | 'soft' | 'ground' | 'pane';
type Programs = Record<Name, WebGLProgram>;
const SOURCES: Readonly<Record<Name, readonly [string, string]>> = {
  flow: [QUAD, FLOW],
  soft: [QUAD, SOFT],
  ground: [QUAD, GROUND],
  pane: [PANE_V, PANE_F],
};
const NAMES = Object.keys(SOURCES) as Name[];
function contextOf(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('no webgl2');
  return gl;
}
/** Asks for a program and doesn't look at it yet: whoever looks waits until it is there. */
function asked(gl: WebGL2RenderingContext, [v, f]: readonly [string, string]): WebGLProgram {
  const p = gl.createProgram();
  for (const [k, src] of [
    [gl.VERTEX_SHADER, v],
    [gl.FRAGMENT_SHADER, f],
  ] as const) {
    const s = gl.createShader(k)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(p, s);
  }
  gl.bindAttribLocation(p, 0, 'a');
  gl.linkProgram(p);
  return p;
}
const askAll = (gl: WebGL2RenderingContext): Programs =>
  Object.fromEntries(NAMES.map((name) => [name, asked(gl, SOURCES[name])])) as Programs;
/** Throws where a program can't be made. */
function checked(gl: WebGL2RenderingContext, programs: Programs): Programs {
  for (const p of Object.values(programs))
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(
        [gl.getProgramInfoLog(p), ...(gl.getAttachedShaders(p) ?? []).map((s) => gl.getShaderInfoLog(s))].join(' ').trim() || 'link',
      );
  return programs;
}
/**
 * Starts the liquid without holding up the page. On a PC the four programs are translated into Direct3D first, and on a first visit the page stood
 * still for half a second while it waited for them. There they are asked for together, and the page goes on until all of them have come; elsewhere it
 * begins at once. A PC that wakes up, or whose graphics start anew, takes everything drawn away: `gone` says so, and `begin` comes again as soon as
 * the graphics are back. `fail`: this browser can't draw it. What it returns stops all of it.
 */
const keptLiquids = new WeakMap<HTMLCanvasElement, Liquid>();
/** What was asked for ahead (`drawAhead`). Whoever starts the liquid on that canvas takes it over. */
const askedAhead = new WeakMap<HTMLCanvasElement, Programs>();
const REAP_HIDDEN_EVENT = 'intafaced:reap-hidden';

export function startLiquid(
  canvas: HTMLCanvasElement,
  { begin, gone, fail }: { begin(liquid: Liquid): void; gone(): void; fail(): void },
  apple = isApple(),
): () => void {
  let next = 0;
  const start = (): void => {
      const kept = keptLiquids.get(canvas);
      if (kept && kept.reuse()) {
        begin(kept);
        return;
      }
      try {
        const gl = contextOf(canvas),
          // Only a browser with this one says how far a program is without waiting for it, and only of what is asked for after it is switched on.
          ext = apple ? null : (gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null),
          programs = askedAhead.get(canvas) ?? askAll(gl);
        askedAhead.delete(canvas);
        const look = (): void => {
          if (ext && !gl.isContextLost() && NAMES.some((name) => !gl.getProgramParameter(programs[name], ext.COMPLETION_STATUS_KHR))) {
            next = requestAnimationFrame(look);
            return;
          }
          let liquid: Liquid;
          try {
            liquid = new Liquid(canvas, programs);
          } catch {
            fail();
            return;
          }
          keptLiquids.set(canvas, liquid);
          begin(liquid);
        };
        look();
      } catch {
        fail();
      }
    },
    lost = (e: Event): void => {
      // Without this the browser never gives it back.
      e.preventDefault();
      cancelAnimationFrame(next);
      keptLiquids.delete(canvas);
      gone();
    };
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', start);
  start();
  return () => {
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', start);
    cancelAnimationFrame(next);
  };
}
/** Whether the liquid was drawn there already, or is about to be. */
export const stands = (canvas: HTMLCanvasElement): boolean => keptLiquids.has(canvas) || askedAhead.has(canvas);
/**
 * Draws the liquid once on a canvas that nobody sees yet, and lets it rest there. The first picture of all is the dear one: a machine without a graphics
 * chip works 110 ms on it, and the page stands still for as long. `free` is waited for between two steps, and `gone` ends it.
 */
export async function drawAhead(
  canvas: HTMLCanvasElement,
  { tone, calm, w, h, free, gone }: { tone: Tint; calm: number; w: number; h: number; free(): Promise<void>; gone(): boolean },
): Promise<void> {
  if (stands(canvas)) return;
  const gl = contextOf(canvas);
  await free();
  if (gone() || stands(canvas)) return;
  const ext = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null,
    programs = askAll(gl);
  askedAhead.set(canvas, programs);
  do await free();
  while (!gone() && ext && !gl.isContextLost() && NAMES.some((name) => !gl.getProgramParameter(programs[name], ext.COMPLETION_STATUS_KHR)));
  // Somebody went there in the meantime, and took it over.
  if (gone() || askedAhead.get(canvas) !== programs) return;
  askedAhead.delete(canvas);
  const liquid = new Liquid(canvas, programs);
  keptLiquids.set(canvas, liquid);
  liquid.calm = calm;
  liquid.drawOnce(tone, w, h);
}
const NEAR = [0, 1] as const,
  FROST = [2, 3] as const,
  WET = [4, 5] as const;

export class Liquid {
  readonly panes = new Map<unknown, Pane>();
  private readonly gl: WebGL2RenderingContext;
  private readonly prog: Programs;
  private readonly at: Record<Name, Record<string, WebGLUniformLocation | null>>;
  private readonly tex: { t: WebGLTexture; f: WebGLFramebuffer; w: number; h: number }[] = [];
  private readonly quad: WebGLVertexArrayObject;
  private readonly paneVao: WebGLVertexArrayObject;
  private readonly buf: WebGLBuffer;
  private data = new Float32Array(0);
  private many = 0;
  private packed = 0;
  /** What it shows, and what it is on its way to: six streams, where each ends, ink, ground, glass, rim. */ private is = new Float32Array(
    36,
  );
  private to = new Float32Array(36);
  private tinted = false;
  private lamp = [0.4, 0.2];
  private aim = [0.4, 0.2];
  private raf = 0;
  private sleep = 0;
  private closed = false;
  private paused = false;
  private last = 0;
  private stale = true;
  /** Its own time, in ms: it stands still while the hand is busy, and nothing jumps when it goes on. */
  private clock = Math.random() * 1_040_000;
  private speed = 1;
  /** When somebody last moved, pressed, typed or came back to this page. */ private hand = performance.now();
  private told = 0;
  private busy = 0;
  private over = 0;
  private step = 0;
  private readonly watch: Watch;
  /** Hears of every picture, right after it was drawn. */ readonly after = new Set<() => void>();
  /** Which of the two pictures is behind us, when that was, whether the next one is there, and whether both still show the right tone and size. */
  private back = 0;
  private from = 0;
  private ahead = false;
  private fresh = false;
  private calmed = 0;
  private wide = 0;
  private high = 0;
  private readonly sizes: ResizeObserver;
  private offAway: () => void;
  /** Asked before every picture: where the panes stand now. True while one of them moves. */
  measure: () => boolean = () => false;
  calm = 0;
  still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  seed: number | null = null;
  constructor(
    readonly canvas: HTMLCanvasElement,
    programs?: Programs,
  ) {
    const gl = (this.gl = contextOf(canvas));
    this.prog = checked(gl, programs ?? askAll(gl));
    const of = (p: WebGLProgram, ...n: string[]): Record<string, WebGLUniformLocation | null> =>
      Object.fromEntries(n.map((x) => [x, gl.getUniformLocation(p, x)]));
    this.at = {
      flow: of(this.prog.flow, 'size', 't', 'calm', 'hue', 'upto', 'ink', 'base'),
      soft: of(this.prog.soft, 's', 'step'),
      ground: of(this.prog.ground, 's', 's2', 'grain', 'far'),
      pane: of(this.prog.pane, 'clear', 'clear2', 'frost', 'frost2', 'screen', 'lamp', 'k', 'far', 'fill', 'rimc', 'cssRim'),
    };
    gl.useProgram(this.prog.soft);
    gl.uniform1i(this.at.soft['s']!, 0);
    gl.useProgram(this.prog.ground);
    gl.uniform1i(this.at.ground['s']!, 0);
    gl.uniform1i(this.at.ground['s2']!, 1);
    gl.uniform1f(this.at.ground['grain']!, 0.012);
    gl.useProgram(this.prog.pane);
    ['clear', 'clear2', 'frost', 'frost2'].forEach((n, i) => gl.uniform1i(this.at.pane[n]!, i));
    const corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const base = (): WebGLVertexArrayObject => {
      const v = gl.createVertexArray();
      gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, corners);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      return v;
    };
    this.quad = base();
    this.paneVao = base();
    this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    for (const [name, n, at] of [
      ['box', 4, 0],
      ['tint', 4, 4],
      ['how', 4, 8],
      ['on', 1, 12],
    ] as const) {
      const i = gl.getAttribLocation(this.prog.pane, name);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, 52, at * 4);
      gl.vertexAttribDivisor(i, 1);
    }
    for (let i = 0; i < 6; i++) {
      const t = gl.createTexture(),
        f = gl.createFramebuffer();
      this.tex.push({ t, f, w: 0, h: 0 });
    }
    this.watch = new Watch(gl);
    // One canvas pixel can span seven screen pixels on a wide software renderer.
    // Keep the refraction in the liquid and let the page draw just the thin rim at full resolution.
    canvas.toggleAttribute('data-css-rim', this.watch.software);
    gl.uniform1i(this.at.pane['cssRim']!, Number(this.watch.software));
    if (this.watch.software) this.step = STEPS.length - 1;
    this.size();
    this.sizes = new ResizeObserver(() => {
      this.size();
      if (this.stale) this.draw(false);
    });
    this.sizes.observe(canvas);
    addEventListener('pointermove', this.point, { passive: true });
    for (const k of HANDS) addEventListener(k, this.here, { capture: true, passive: true });
    this.offAway = onAway(() => {
      this.hand = performance.now();
      this.wake();
    });
    this.wake();
  }
  private readonly onHiddenLost = (e: Event): void => {
    e.preventDefault();
    this.close();
  };
  private readonly onReapHidden = (): void => {
    if (!this.canvas.isConnected) this.close();
  };
  /** One picture of that size, with a pane on it so that the glass is drawn too. Then it rests until somebody comes. */
  drawOnce(tone: Tint, w: number, h: number): void {
    this.tone(tone);
    this.wide = w;
    this.high = h;
    this.panes.set(this, { x: w / 4, y: h / 4, w: w / 2, h: h / 2, r: 10, dark: 0.36, tint: [0, 0, 0, 0], lift: 20, edge: 17, on: 1 });
    this.draw(false);
    this.panes.delete(this);
    this.gl.flush();
    this.pause();
  }
  /** Stop all loops and listeners while hidden inside <Activity> without tearing down compiled WebGL shaders. */
  pause(): void {
    if (this.closed || this.paused) return;
    this.paused = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    clearTimeout(this.sleep);
    this.sleep = 0;
    this.sizes.disconnect();
    removeEventListener('pointermove', this.point);
    for (const k of HANDS) removeEventListener(k, this.here, { capture: true });
    this.offAway();
    // Keep preventDefault() armed for context loss while hidden so the browser can restore WebGL on return.
    this.canvas.addEventListener('webglcontextlost', this.onHiddenLost);
    addEventListener(REAP_HIDDEN_EVENT, this.onReapHidden);
  }
  /** Resume a paused liquid when its canvas returns to visible <Activity>. Returns false if already closed/lost. */
  reuse(): boolean {
    if (this.closed || this.gl.isContextLost() === true) return false;
    if (!this.paused) return true;
    this.paused = false;
    this.canvas.removeEventListener('webglcontextlost', this.onHiddenLost);
    removeEventListener(REAP_HIDDEN_EVENT, this.onReapHidden);
    this.hand = performance.now();
    this.size();
    this.sizes.observe(this.canvas);
    addEventListener('pointermove', this.point, { passive: true });
    for (const k of HANDS) addEventListener(k, this.here, { capture: true, passive: true });
    this.offAway = onAway(() => {
      this.hand = performance.now();
      this.wake();
    });
    this.touch();
    return true;
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.paused = false;
    keptLiquids.delete(this.canvas);
    this.canvas.removeEventListener('webglcontextlost', this.onHiddenLost);
    removeEventListener(REAP_HIDDEN_EVENT, this.onReapHidden);
    cancelAnimationFrame(this.raf);
    clearTimeout(this.sleep);
    this.sizes.disconnect();
    removeEventListener('pointermove', this.point);
    for (const k of HANDS) removeEventListener(k, this.here, { capture: true });
    this.offAway();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  private point = (e: PointerEvent): void => {
    this.aim = [e.clientX / innerWidth, e.clientY / innerHeight];
    this.hand = performance.now();
    if (this.flows || (STEPS[this.step]!.light && !this.still)) this.wake();
  };
  private here = (): void => {
    const was = this.hand;
    this.hand = performance.now();
    if (this.hand - was > ALONE && this.flows) this.wake();
  };
  /** Its size is read when it changes, never while it draws. */
  private size(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (w !== this.wide || h !== this.high) {
      this.wide = w;
      this.high = h;
      this.stale = true;
    }
  }
  /** Something is to be drawn at the next picture, not when the liquid would flow on by itself. */
  wake = (): void => {
    if (this.raf || this.closed || this.paused || away()) return;
    clearTimeout(this.sleep);
    this.sleep = 0;
    this.raf = requestAnimationFrame(this.frame);
  };
  /** Takes another tone. It doesn't jump there, it runs into it. */
  tone(l: Tint): void {
    const was = this.to;
    packTint(l, (this.to = new Float32Array(36)));
    if (!this.tinted) {
      this.is.set(this.to);
      this.tinted = true;
      this.fresh = false;
      // The same one once more: what is drawn already stays.
    } else if (this.to.some((v, i) => v !== was[i])) this.fresh = false;
    this.touch();
  }
  touch(): void {
    this.stale = true;
    this.wake();
  }
  private fit(i: number, w: number, h: number): void {
    const x = this.tex[i]!,
      { gl } = this;
    if (x.w === w && x.h === h) return;
    x.w = w;
    x.h = h;
    gl.bindTexture(gl.TEXTURE_2D, x.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT],
      [gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT],
    ] as const)
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, x.f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x.t, 0);
    this.fresh = false;
  }
  /** Draws at once, for who needs its picture in this very moment. */
  redraw(): void {
    if (this.closed) return;
    this.stale = true;
    this.draw(false);
  }
  /** The hand scrolls, types or drags: until then only what moves is drawn, and the chip belongs to that. */
  rest(ms: number): void {
    this.busy = Math.max(this.busy, performance.now() + ms);
  }
  /** A sheet lies over the page: the liquid slows to a stand and flows on when the sheet is gone. */
  cover(): () => void {
    let on = true;
    this.over++;
    this.wake();
    return () => {
      if (!on) return;
      on = false;
      this.over--;
      this.wake();
    };
  }
  private get flows(): boolean {
    return !this.still && this.seed === null && STEPS[this.step]!.every < Infinity;
  }
  private frame = (now: number): void => {
    if (away()) {
      this.raf = 0;
      return;
    }
    const moving = this.measure();
    if (moving) this.size();
    const { every, light } = STEPS[this.step]!,
      dt = Math.min(100, now - this.told),
      { flows } = this;
    this.told = now;
    const by = this.over ? -dt / 700 : now - this.hand > ALONE ? -dt / LULL : dt / 700;
    this.speed = now < this.busy ? 0 : Math.max(0, Math.min(1, this.speed + by));
    const rests = !this.speed;
    if (flows) this.clock += dt * this.speed;
    const dl = [this.aim[0]! - this.lamp[0]!, this.aim[1]! - this.lamp[1]!],
      swing = light && !this.still && !rests && Math.abs(dl[0]!) + Math.abs(dl[1]!) > 0.004;
    if (every === Infinity) this.is.set(this.to);
    const turns = blend(this.is, this.to, now - this.last);
    if (turns) this.fresh = false;
    // Draw only when something actually changed (measure() calls touch() -> stale when any pane moves/rises).
    if (turns || this.stale || (flows && !rests && now - this.last > every) || (swing && now - this.last > LIGHT)) {
      if (swing) {
        const f = 1 - Math.exp(-(now - this.last) / 180);
        this.lamp = [this.lamp[0]! + dl[0]! * f, this.lamp[1]! + dl[1]! * f];
      }
      this.last = now;
      this.draw(turns);
    }
    // While nothing moves it sleeps until the liquid has flown on. Once a second it looks where the panes stand, whatever happens.
    this.raf = 0;
    if (moving || turns || swing) this.wake();
    else {
      clearTimeout(this.sleep);
      this.sleep = window.setTimeout(
        this.wake,
        sleepFor({
          rests,
          flows,
          over: this.over,
          busy: this.busy,
          now,
          every,
          elapsed: performance.now() - this.last,
          wakesOnBusy: (flows || (light && !this.still)) && now - this.hand <= ALONE,
        }),
      );
    }
  };
  /** One picture of the liquid, clear and frosted, as it is at that moment. */
  private flow(i: number, clock: number): void {
    const { gl, at, is } = this,
      full = (): void => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4),
      into = (n: number): void => {
        const x = this.tex[n]!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, x.f);
        gl.viewport(0, 0, x.w, x.h);
      };
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(this.prog.flow);
    into(NEAR[i]!);
    gl.uniform2f(at.flow['size']!, this.canvas.width, this.canvas.height);
    gl.uniform1f(at.flow['t']!, this.seed ?? clock / 26_000);
    gl.uniform1f(at.flow['calm']!, this.calm);
    gl.uniform3fv(at.flow['hue']!, is.subarray(0, 18));
    gl.uniform1fv(at.flow['upto']!, is.subarray(18, 24));
    gl.uniform3fv(at.flow['ink']!, is.subarray(24, 27));
    gl.uniform3fv(at.flow['base']!, is.subarray(27, 30));
    full();
    const { w, h } = this.tex[WET[0]]!;
    gl.useProgram(this.prog.soft);
    for (const [a, b, dx, dy] of [
      [NEAR[i]!, WET[0], 1, 0],
      [WET[0], WET[1], 0, 1],
      [WET[1], WET[0], 2, 0],
      [WET[0], FROST[i]!, 0, 2],
    ] as const) {
      gl.bindTexture(gl.TEXTURE_2D, this.tex[a]!.t);
      into(b);
      gl.uniform2f(at.soft['step']!, dx / w, dy / h);
      full();
    }
  }
  /** The panes as the graphics chip takes them: only when one of them changed. */
  private pack(k: number): void {
    const { gl } = this;
    let n = 0;
    if (this.data.length < this.panes.size * 13) this.data = new Float32Array(this.panes.size * 26);
    const d = this.data;
    for (const x of this.panes.values()) {
      if (x.on <= 0.001 || x.w <= 1 || x.h <= 1) continue;
      const i = n++ * 13;
      d[i] = x.x * k;
      d[i + 1] = x.y * k;
      d[i + 2] = x.w * k;
      d[i + 3] = x.h * k;
      d.set(x.tint, i + 4);
      d[i + 8] = x.r * k;
      d[i + 9] = x.dark;
      d[i + 10] = x.lift * k;
      d[i + 11] = x.edge * k;
      d[i + 12] = x.on;
    }
    this.many = n;
    this.packed = k;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    if (n) gl.bufferData(gl.ARRAY_BUFFER, d.subarray(0, n * 13), gl.DYNAMIC_DRAW);
  }
  private draw(turns: boolean): void {
    this.step = this.watch.step(this.step);
    const { sharp } = STEPS[this.step]!,
      { gl, canvas, at, clock } = this,
      baseK = Math.min(FINE, devicePixelRatio) * sharp,
      // On software CPU WebGL, cap large viewports to <= 160K pixels so room switches never stall the main thread; hardware GPUs are untouched.
      k = this.watch.software && this.wide * this.high > 0 ? Math.min(baseK, Math.sqrt(160_000 / (this.wide * this.high))) : baseK,
      W = Math.round(this.wide * k),
      H = Math.round(this.high * k);
    if (!W || !H) return;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
      this.fresh = false;
    }
    const px = Math.min(1, Math.sqrt((620_000 * sharp) / (W * H))),
      w = Math.max(2, Math.round(W * px)),
      h = Math.max(2, Math.round(H * px));
    for (const i of NEAR) this.fit(i, w, h);
    for (const i of [...FROST, ...WET]) this.fit(i, Math.max(2, w >> 2), Math.max(2, h >> 2));
    if (this.stale || this.packed !== k) this.pack(k);
    this.stale = false;
    this.watch.begin();
    // The picture behind us, the next one, and how far between them we are.
    const flows = this.flows && !turns,
      late = clock - this.from; // a quarter behind: so no picture is ever sharper than the next one
    if (this.calm !== this.calmed) {
      this.calmed = this.calm;
      this.fresh = false;
    }
    if (!this.fresh || (flows && this.ahead && late >= 2 * APART)) {
      this.from = flows ? clock - APART / 4 : clock;
      this.flow(this.back, this.from);
      this.fresh = true;
      this.ahead = false;
    } else if (flows && this.ahead && late >= APART) {
      this.back = 1 - this.back;
      this.from += APART;
      this.ahead = false;
    }
    if (flows && !this.ahead) {
      this.flow(1 - this.back, this.from + APART);
      this.ahead = true;
    }
    const far = this.ahead ? Math.max(0, Math.min(1, (clock - this.from) / APART)) : 0,
      see = (...n: number[]): void =>
        n.forEach((x, i) => {
          gl.activeTexture(gl.TEXTURE0 + i);
          gl.bindTexture(gl.TEXTURE_2D, this.tex[x]!.t);
        });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    gl.useProgram(this.prog.ground);
    see(NEAR[this.back]!, NEAR[1 - this.back]!, FROST[this.back]!, FROST[1 - this.back]!);
    gl.uniform1f(at.ground['far']!, far);
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (this.many) this.glass(W, H, k, far);
    this.watch.end();
    for (const f of this.after) f();
  }
  private glass(W: number, H: number, k: number, far: number): void {
    const { gl, at, is } = this;
    gl.useProgram(this.prog.pane);
    gl.uniform1f(at.pane['far']!, far);
    gl.uniform2f(at.pane['screen']!, W, H);
    gl.uniform2f(at.pane['lamp']!, this.lamp[0]!, this.lamp[1]!);
    gl.uniform1f(at.pane['k']!, Math.max(1, k * 0.75));
    gl.uniform3fv(at.pane['fill']!, is.subarray(30, 33));
    gl.uniform3fv(at.pane['rimc']!, is.subarray(33, 36));
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.paneVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.many);
  }
}

interface WatchContext extends RendererContext {
  readonly QUERY_RESULT_AVAILABLE: number;
  readonly QUERY_RESULT: number;
  createQuery(): WebGLQuery | null;
  beginQuery(target: number, query: WebGLQuery): void;
  endQuery(target: number): void;
  deleteQuery(query: WebGLQuery | null): void;
  getQueryParameter(query: WebGLQuery, pname: number): unknown;
}

/** How long the graphics chip needs for one picture, asked of the chip itself at the first ones and then at every eighth. It never makes the page wait for the answer. */
export class Watch {
  readonly software: boolean;
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private asks: WebGLQuery | null = null;
  private open = false;
  private n = 0;
  private stuck = 0;
  private took: number[] = [];
  private since = performance.now();
  private wait = 20_000;
  constructor(private readonly gl: WatchContext) {
    this.software = isSoftwareGpu(gl);
    this.ext = this.software ? null : (gl.getExtension('EXT_disjoint_timer_query_webgl2') as Watch['ext']);
  }
  begin(): void {
    const { gl, ext } = this;
    if (!ext || this.asks || (++this.n > 24 && this.n % 8)) return;
    this.asks = gl.createQuery();
    if (!this.asks) return;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, this.asks);
    this.open = true;
  }
  end(): void {
    if (this.open) {
      this.gl.endQuery(this.ext!.TIME_ELAPSED_EXT);
      this.open = false;
    }
  }
  /** The step to draw at from now on. The first pictures count only when they are far too slow: they pay for everything that is new. */
  step(now: number): number {
    const { gl, ext, asks } = this;
    if (!ext || !asks || !gl.getQueryParameter(asks, gl.QUERY_RESULT_AVAILABLE)) return now;
    const ms = (gl.getQueryParameter(asks, gl.QUERY_RESULT) as number) / 1e6;
    gl.deleteQuery(asks);
    this.asks = null;
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return now;
    this.stuck = ms > STUCK ? this.stuck + 1 : 0;
    if (this.stuck > 1) {
      this.took = [];
      this.since = performance.now();
      return STEPS.length - 1;
    }
    if (this.n < 24) return now;
    this.took.push(ms);
    if (this.took.length < 5) return now;
    if (this.took.length > 5) this.took.shift();
    const mid = [...this.took].sort((a, b) => a - b)[2]!,
      t = performance.now();
    if (mid > SLOW && now < STEPS.length - 1) {
      this.took = [];
      this.since = t;
      return now + 1;
    }
    // Up again only after a while, and after a longer one each time, so that it doesn't go back and forth.
    if (now && mid < QUICK && t - this.since > this.wait) {
      this.took = [];
      this.since = t;
      this.wait *= 3;
      return now - 1;
    }
    return now;
  }
}
