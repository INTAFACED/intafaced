/**
 * The phone's liquid. The same dark liquid and the same glass as on the desktop, drawn for a page that a thumb throws. The canvas lies in what
 * scrolls, two screens tall, and shows one place of an endless liquid: so letters and glass move as one, without a picture being drawn while
 * the page flies. It is moved and drawn again only when the page comes near its edge. The liquid flows while somebody looks and comes to rest
 * after a while, and while a sheet lies over it, so that a phone in the hand stays cool.
 */
export interface Glass {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  dark: number;
  tint: readonly [number, number, number, number];
  lift: number;
  edge: number;
  on: number;
}
import { blend, isSoftwareGpu, packTint, type Tint } from '../glass/material.ts';

export const QUAD = `#version 300 es
in vec2 a; out vec2 uv; void main(){ uv=a*.5+.5; gl_Position=vec4(a,0.,1.); }`;

/** `part`: the piece of the page that is drawn, in px (left, top, width, height). Every place is counted from the top of the page, so the same fold stands at the same line whoever draws it. */
export const FLOW = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform vec4 part; uniform float wide; uniform float t; uniform vec3 hue[6]; uniform float upto[6]; uniform vec3 ink,base;
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;} vec2 mod289(vec2 x){return x-floor(x*(1./289.))*289.;} vec3 permute(vec3 x){return mod289(((x*34.)+1.)*x);}
float sn(vec2 v){ const vec4 C=vec4(.211324865405187,.366025403784439,-.577350269189626,.024390243902439); vec2 i=floor(v+dot(v,C.yy)),x0=v-i+dot(i,C.xx); vec2 i1=(x0.x>x0.y)?vec2(1.,0.):vec2(0.,1.); vec4 x12=x0.xyxy+C.xxzz; x12.xy-=i1; i=mod289(i);
  vec3 p=permute(permute(i.y+vec3(0.,i1.y,1.))+i.x+vec3(0.,i1.x,1.)); vec3 m=max(.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.); m=m*m; m=m*m; vec3 x=2.*fract(p*C.www)-1.,h=abs(x)-.5,ox=floor(x+.5),a0=x-ox; m*=1.79284291400159-.85373472095314*(a0*a0+h*h);
  vec3 g; g.x=a0.x*x0.x+h.x*x0.y; g.yz=a0.yz*x12.xz+h.yz*x12.yw; return 130.*dot(m,g); }
vec2 bend(vec2 p){ p+=.42*vec2(sn(p*.55+vec2(t,3.)),sn(p*.55+vec2(7.,-t))); p+=.16*vec2(sn(p*1.3+vec2(-t*1.3,11.)),sn(p*1.3+vec2(4.,t))); return p; }
float high(vec2 p){ vec2 q=bend(p); float a=sn(q*.62+vec2(.3*t,0.)); return sin(a*4.2+q.x*1.5-q.y*2.3+t*.6)*.5+a*.35; }
vec3 of(float u){ vec3 c=hue[0]; for(int i=1;i<6;i++) c=mix(c,hue[i],smoothstep(upto[i-1]-.09,upto[i-1]+.09,u)); return c; }
void main(){
  // One fold is as wide as on the Mac, so that a hand's width of it shows the same silk.
  vec2 px=vec2(part.x+uv.x*part.z,part.y+(1.-uv.y)*part.w); vec2 p=vec2(px.x-wide*.5,300.-px.y)/400.; float e=.012; float h=high(p),hx=high(p+vec2(e,0.))-h,hy=high(p+vec2(0.,e))-h;
  vec3 n=normalize(vec3(-hx/e*.34,-hy/e*.34,1.)); vec3 l=normalize(vec3(-.45,.75,.62)); vec3 r=reflect(vec3(0.,0.,-1.),n);
  float body=smoothstep(-.1,1.15,dot(n,l)); float sheen=pow(max(dot(r,l),0.),7.); float back=pow(max(dot(n,normalize(vec3(.8,-.5,.35))),0.),3.);
  float u=clamp(.5+.62*sn(bend(p*.55+5.)*.5+vec2(0.,t*.4)),0.,1.); vec3 c=of(u);
  float shade=smoothstep(-1.05,.9,h); float glint=pow(max(dot(r,normalize(vec3(-.3,.85,.45))),0.),26.);
  o=vec4(base+mix(ink,c*.55,.22)*(.16+1.05*body*shade)+c*sheen*.62*shade+mix(c,vec3(1.),.6)*glint*.16*shade+mix(c,ink,.4)*back*.10,1.);
}`;
const SOFT = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D s; uniform vec2 step;
void main(){ vec3 c=texture(s,uv).rgb*.1964; float w[5]=float[](.1747,.1210,.0650,.0270,.0141); for(int i=0;i<5;i++){ vec2 d=step*(float(i)*1.6+1.3); c+=(texture(s,uv+d).rgb+texture(s,uv-d).rgb)*w[i]; } o=vec4(c,1.); }`;
const GROUND = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D s,s2; uniform float grain,far; uniform vec3 foot; uniform vec3 base;
float rnd(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
// The first figures stand on the open liquid without glass. There it lies quieter, so that they are the brightest thing; beside and below them it is as light as on the Mac, only that a bright fold never glares: words stand on it here.
void main(){ vec3 c=mix(texture(s,uv).rgb,texture(s2,uv).rgb,far); float m=max(c.r,max(c.g,c.b)); if(m>.09) c*=(.09+(m-.09)*.45)/m; float y=foot.x+(1.-uv.y)*foot.y; vec2 q=vec2((uv.x-.30)/.62,(y-150.)/150.); c*=1.-.62*exp(-dot(q,q)); c=mix(base,c,smoothstep(0.,150.,foot.z-y)); o=vec4(c+(rnd(gl_FragCoord.xy)-.5)*grain,1.); }`;

const PANE_V = `#version 300 es
in vec2 a; in vec4 box; in vec4 tint; in vec4 how; in float on; uniform vec2 screen; uniform vec3 finger; out vec2 p; flat out vec4 b; flat out vec4 c; flat out vec4 h; flat out vec2 s; out vec2 at;
void main(){ float m=how.z*2.6+4.; vec2 half_=box.zw*.5; p=a*(half_+m); vec2 q=box.xy+half_+p; at=q; b=box; c=tint; h=how; vec2 f=abs(finger.xy-box.xy-half_); s=vec2(on,f.x<half_.x&&f.y<half_.y?finger.z:0.); gl_Position=vec4(q.x/screen.x*2.-1.,1.-q.y/screen.y*2.,0.,1.); }`;
/** how: radius, darkness, lift, edge. The light under a finger gathers inside the pane it lies on, and nowhere else. */
const PANE_F = `#version 300 es
precision highp float; in vec2 p; in vec2 at; flat in vec4 b; flat in vec4 c; flat in vec4 h; flat in vec2 s; out vec4 o;
uniform sampler2D clear,clear2,frost,frost2; uniform vec2 screen; uniform vec3 finger; uniform float k,unit,far; uniform vec3 fill;
// Corners are circles, because the page draws the bright line on top of them, as sharp as the screen is.
float sd(vec2 q,vec2 e,float r){ q=abs(q)-e+r; if(min(q.x,q.y)<=0.) return max(q.x,q.y)-r; return length(q)-r; }
float rnd(vec2 q){ return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453); }
vec3 see(sampler2D t,sampler2D t2,vec2 q){ q=vec2(q.x/screen.x,1.-q.y/screen.y); return mix(textureLod(t,q,0.).rgb,textureLod(t2,q,0.).rgb,far); }
// Behind letters the liquid keeps its light and gives up some of its colour: green belongs to the folds and the edges.
vec3 milk(vec2 q){ vec3 x=see(frost,frost2,q); return mix(x,vec3(dot(x,vec3(.3,.5,.2))),.30); }
// A bright fold that passes under a pane shines through it, but never turns the whole pane pale: every pane lies equally dark, as on the Mac.
vec3 even(vec3 q){ float m=max(q.r,max(q.g,q.b)); return m>.07?q*((.07+(m-.07)*.42)/m):q; }
/** The light under a finger: a breath on the glass, and more of it where the rim is. */
vec3 touch(float rim){ if(s.y<=0.) return vec3(0.); vec2 f=(at-finger.xy)/unit; float z=dot(f,f); return s.y*(.036*exp(-z/2600.)+.40*rim*exp(-z/7600.))*vec3(.86,.94,1.); }
void main(){
  vec2 e=b.zw*.5; float r=min(h.x,min(e.x,e.y)); float d=sd(p,e,r);
  // Further in than its edge a pane is only frosted. That is most of it, so it is said first.
  if(-d>=h.w){ vec3 col=mix(mix(even(milk(at)*1.15),fill,h.y),c.rgb,c.a)+touch(0.); col+=(1.-smoothstep(0.,e.y*2.,p.y+e.y))*.012; col+=(rnd(gl_FragCoord.xy)-.5)*.010; o=vec4(col*s.x,s.x); return; }
  // It ends just inside its box, under the page's own line, so that nothing soft stands outside of it.
  float in_=smoothstep(.15*k,-.95*k,d);
  float off=max(sd(p-vec2(0.,h.z*.42),e,r),0.); float shade=h.z>0.?.50*exp(-off*off/(h.z*h.z*.9))*(1.-in_):0.;
  if(in_<=0.){ o=vec4(0.,0.,0.,shade*s.x); return; }
  // The bending turns a corner in a wider arc than its outline, so that light flows around it instead of breaking there.
  float R=min(max(r,h.w*1.5),min(e.x,e.y)); vec2 g=vec2(sd(p+vec2(.6,0.),e,R)-sd(p-vec2(.6,0.),e,R),sd(p+vec2(0.,.6),e,R)-sd(p-vec2(0.,.6),e,R)); g/=max(length(g),1e-4);
  float u=clamp(-sd(p,e,R)/h.w,0.,1.),bev=1.-u; float push=pow(bev,2.4)*h.w*3.1;
  vec2 q=at-g*push;
  vec3 sharp=vec3(see(clear,clear2,at-g*push*.93).r,see(clear,clear2,q).g,see(clear,clear2,at-g*push*1.08).b); sharp.b=max(sharp.b,sharp.g*.64); sharp.r=min(sharp.r,sharp.b*.8); sharp=mix(sharp,vec3(dot(sharp,vec3(.3,.5,.2))),.14); // light that is taken apart runs from the tone's own green to blue, never through yellow
  vec3 soft=milk(q);
  vec3 col=mix(sharp*1.35,even(soft*1.15),smoothstep(.0,.9,u));
  float dark=h.y*(1.-.45*pow(bev,1.6)); col=mix(col,fill,dark); col=mix(col,c.rgb,c.a);
  float face=dot(g,normalize(vec2(-.42,-.90))); float rim=smoothstep(2.1*k,0.,-d);
  // What needs the person carries its own colour into its edge.
  col+=pow(bev,3.6)*c.rgb*c.a*1.35; col+=rim*c.rgb*c.a*(.8+.9*max(face,0.)); col+=pow(bev,3.2)*(.055*max(face,0.)+.028*max(-face,0.))*vec3(.85,.93,1.);
  col+=(1.-smoothstep(0.,e.y*2.,p.y+e.y))*.012+touch(rim); col+=(rnd(gl_FragCoord.xy)-.5)*.010;
  float a=in_+shade*(1.-in_); o=vec4(col*in_*s.x,a*s.x);
}`;

/** What the liquid is at one moment: enough for somebody else to draw another piece of the very same one. */
export interface Moment {
  t: number;
  wide: number;
  is: Float32Array;
}
export function pourInto(gl: WebGL2RenderingContext, at: Record<string, WebGLUniformLocation | null>, { t, wide, is }: Moment): void {
  gl.uniform1f(at['t']!, t);
  gl.uniform1f(at['wide']!, wide);
  gl.uniform3fv(at['hue']!, is.subarray(0, 18));
  gl.uniform1fv(at['upto']!, is.subarray(18, 24));
  gl.uniform3fv(at['ink']!, is.subarray(24, 27));
  gl.uniform3fv(at['base']!, is.subarray(27, 30));
}
/** The liquid that is on the screen, how far the page is scrolled, and who wants to hear when one of the two changed (lens.tsx). */
export const shown: {
  liquid: Liquid | null;
  scroll: number;
  heard: Set<(now?: number) => void>;
  /** `now`: this frame is for the liquid alone, and nothing else moves. */ tell(now?: number): void;
} = {
  liquid: null,
  scroll: 0,
  heard: new Set(),
  tell(now) {
    for (const f of this.heard) f(now);
  },
};

type Name = 'flow' | 'soft' | 'ground' | 'pane';
/** No more points than this to one px of the page: liquid and glass are soft, and every sharp line on them is drawn by the page. */
const FINE = 1.5;
/** How far above its first line the liquid still stands, for a page that is pulled down. */
const ABOVE = 220;
/** While it only flows, the next picture comes once this many ms have passed. */
const FLOWS = 64;
/** Keyframe spacing in `t` units (~160 ms of flow at t += dt/24_000): cross-faded between two keyframes at 15 fps so FLOW+SOFT runs 2.5× less often. */
const APART_T = 160 / 24_000;
const NEAR = [0, 1] as const,
  FROST = [2, 3] as const,
  WET = 4;
/** It gets up so long before that picture is due, so that it never comes a frame late. */
const EARLY = 12;

export class Liquid {
  readonly panes = new Map<unknown, Glass>();
  private gl!: WebGL2RenderingContext;
  private prog!: Record<Name, WebGLProgram>;
  private at!: Record<Name, Record<string, WebGLUniformLocation | null>>;
  private tex: { t: WebGLTexture; f: WebGLFramebuffer; w: number; h: number }[] = [];
  private quad!: WebGLVertexArrayObject;
  private paneVao!: WebGLVertexArrayObject;
  private buf!: WebGLBuffer;
  private data = new Float32Array(13 * 64);
  /** What it shows and what it is on its way to, as the Mac's liquid keeps it. */ private is = new Float32Array(36);
  private to = new Float32Array(36);
  private tinted = false;
  private raf = 0;
  /** It sleeps from one picture to the next, and for how long. */ private nap: ReturnType<typeof setTimeout> | undefined;
  private slept = 0;
  private last = 0;
  private t = 12 + Math.random() * 20;
  private slot = 0;
  private fromT = 0;
  private ahead = false;
  private speed = 1;
  private fresh = false;
  private stale = true;
  private since = 0;
  private lost = false;
  /** The place of the page the canvas shows, in px of the page. */
  private top = -ABOVE;
  private high = 0;
  private wide = 0;
  private long = 0;
  private finger = { x: 0, y: 0, on: 0, want: 0 };
  private awake = performance.now() + 20_000;
  /** Somebody asked it to look: whoever floats above hears of that frame too, also when nothing had to be drawn. */ private asked = false;
  /** Asked while something moves: where the panes stand. True as long as they do. */
  measure: () => boolean = () => false;
  /** Something lies over it, or the page flies: nothing flows. */
  held = false;
  flying = false;
  readonly fixed: boolean;
  private readonly soft: boolean;
  private lateFrames = 0;
  private sampleUntil = 0;
  private active = false;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  constructor(
    readonly canvas: HTMLCanvasElement,
    seed: number | null,
    private readonly onStall: () => void,
  ) {
    this.fixed = seed !== null;
    if (seed !== null) this.t = seed;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' });
    if (!gl) throw new Error('no webgl2');
    this.gl = gl;
    this.soft = isSoftwareGpu(gl);
    if (this.calm || this.fixed || this.soft) this.speed = 0;
    this.build();
    canvas.addEventListener('webglcontextlost', this.lose);
    canvas.addEventListener('webglcontextrestored', this.back);
    document.addEventListener('visibilitychange', this.visibility);
    document.addEventListener('pointerdown', this.interact, true);
    document.addEventListener('keydown', this.interact, true);
    this.go();
  }
  close(): void {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.nap);
    this.raf = -1;
    this.canvas.removeEventListener('webglcontextlost', this.lose);
    this.canvas.removeEventListener('webglcontextrestored', this.back);
    document.removeEventListener('visibilitychange', this.visibility);
    document.removeEventListener('pointerdown', this.interact, true);
    document.removeEventListener('keydown', this.interact, true);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  // A phone takes the graphics away from a page that was put aside for long. It says so, and gives them back.
  private lose = (e: Event): void => {
    e.preventDefault();
    this.lost = true;
    // Chrome paints a canvas without graphics white.
    this.canvas.style.visibility = 'hidden';
  };
  private back = (): void => {
    this.lost = false;
    this.tex = [];
    this.build();
    this.canvas.style.visibility = '';
    this.fresh = false;
    this.touch();
  };
  private build(): void {
    const { gl } = this;
    const make = (v: string, f: string): WebGLProgram => {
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
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
      return p;
    };
    this.prog = { flow: make(QUAD, FLOW), soft: make(QUAD, SOFT), ground: make(QUAD, GROUND), pane: make(PANE_V, PANE_F) };
    const of = (p: WebGLProgram, ...n: string[]): Record<string, WebGLUniformLocation | null> =>
      Object.fromEntries(n.map((x) => [x, gl.getUniformLocation(p, x)]));
    this.at = {
      flow: of(this.prog.flow, 'part', 'wide', 't', 'hue', 'upto', 'ink', 'base'),
      soft: of(this.prog.soft, 's', 'step'),
      ground: of(this.prog.ground, 's', 's2', 'grain', 'far', 'foot', 'base'),
      pane: of(this.prog.pane, 'clear', 'clear2', 'frost', 'frost2', 'screen', 'finger', 'k', 'unit', 'far', 'fill'),
    };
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
    for (let i = 0; i < 5; i++) this.tex.push({ t: gl.createTexture(), f: gl.createFramebuffer(), w: 0, h: 0 });
  }

  moment(): Moment {
    return { t: this.t, wide: this.wide, is: this.is };
  }

  // ---- what wakes it
  // Loading and waking a tab can both take seconds. Only measure a visible page someone is using.
  private interact = (): void => {
    if (document.hidden || document.readyState !== 'complete') return;
    if (!this.active) this.last = performance.now();
    this.active = true;
    // Check the first frames of the response even if the room has stopped drawing.
    this.sampleUntil = performance.now() + 800;
    this.go();
  };
  private visibility = (): void => {
    this.active = false;
    this.lateFrames = 0;
    this.sampleUntil = 0;
    this.wake();
  };
  private go(): void {
    if (!this.raf && !document.hidden) {
      clearTimeout(this.nap);
      this.slept = 0;
      if (performance.now() - this.last > 80) {
        this.last = performance.now();
        this.lateFrames = 0;
      }
      this.raf = requestAnimationFrame(this.frame);
    }
  }
  /** Somebody is here: it flows on for a while. */
  wake = (): void => {
    this.awake = performance.now() + 14_000;
    this.go();
  };
  touch(): void {
    this.stale = true;
    this.go();
  }
  /** Looks where the panes stand in the next frame. It draws only when one of them moved. */
  look(): void {
    this.asked = true;
    this.go();
  }
  /** Takes another tone. It doesn't jump there, it runs into it. */
  tone(l: Tint): void {
    packTint(l, this.to);
    if (!this.tinted) {
      this.is.set(this.to);
      this.tinted = true;
    }
    this.fresh = false;
    this.touch();
  }
  /** A finger lies on the glass, at a place of the page. */
  press(x: number, y: number): void {
    this.finger = { x, y, on: this.finger.on, want: 1 };
    this.wake();
  }
  move(x: number, y: number): void {
    if (this.finger.want) {
      this.finger.x = x;
      this.finger.y = y;
      this.go();
    }
  }
  lift(): void {
    this.finger.want = 0;
    this.go();
  }

  /** Where the page stands. The canvas follows only when its edge comes near, and then lies ahead of where the page is going. */
  place(scroll: number, view: number, wide: number, long: number): void {
    const high = Math.min(Math.ceil(view * 2.1), long + ABOVE),
      room = view * 0.16,
      end = long - high;
    if (view < 2 || wide < 2) return;
    const near =
      scroll - this.top < Math.min(room, scroll + ABOVE) || this.top + high - scroll - view < Math.min(room, long - scroll - view);
    if (high === this.high && wide === this.wide && long === this.long && !near) return;
    const down = scroll + view / 2 > this.top + high / 2,
      top = Math.round(Math.max(-ABOVE, Math.min(end, scroll - (high - view) * (down ? 0.26 : 0.74))));
    const moved = top !== this.top || high !== this.high || wide !== this.wide;
    this.high = high;
    this.wide = wide;
    this.long = long;
    if (!moved) {
      this.touch();
      return;
    }
    this.top = top;
    this.fresh = false;
    this.touch();
  }

  private frame = (now: number): void => {
    if (this.raf === -1) return;
    this.raf = 0;
    if (document.hidden) return;
    // go() resets the clock after an idle spell. Count only consecutive late frames during motion.
    const gap = now - this.last;
    this.lateFrames = this.active && gap - this.slept > 200 ? this.lateFrames + 1 : 0;
    this.slept = 0;
    if (this.lateFrames === 3) return this.onStall();
    // Input can arrive after the browser timestamps the frame which is about to run.
    const dt = Math.max(0, Math.min(80, gap));
    this.last = now;
    // Leave the last picture behind the sheet. A resize or a new price can
    // dirty it, but only lifting the sheet needs a fresh picture.
    if (this.held) {
      this.speed = 0;
      this.finger.on = 0;
      this.stale = true;
      // Rotation or a restored graphics context needs one new background.
      if (!this.fresh) this.draw();
      if (now < this.sampleUntil || this.lateFrames) this.raf = requestAnimationFrame(this.frame);
      return;
    }
    const moving = this.measure(),
      f = this.finger,
      lit = Math.abs(f.want - f.on) > 0.01;
    if (lit) f.on += (f.want - f.on) * (1 - Math.exp(-dt / (f.want ? 70 : 210)));
    else f.on = f.want;
    const want = now < this.awake && !this.calm && !this.fixed && !this.soft ? 1 : 0;
    this.speed += (want - this.speed) * (1 - Math.exp(-dt / 700));
    if (!want && this.speed < 0.02) this.speed = 0;
    // It is slow: from one picture to the next a fold moves less than half a px, so fifteen a second are enough. Only a pane or a light that moves needs every one.
    let flow = false;
    this.since += dt;
    if (this.speed > 0 && !this.flying && this.since > FLOWS) {
      this.t += (this.since / 24_000) * this.speed;
      this.since = 0;
      flow = true;
    }
    if (this.soft) this.is.set(this.to);
    const turns = blend(this.is, this.to, dt);
    if (turns) this.stale = true;
    // Only redraw WebGL when something actually changed (measure() calls touch() -> stale whenever any pane moves or rises).
    if (flow || lit || this.stale) {
      // While only the liquid flows, the floating glass goes along in this very frame: one of its own would wake the page again.
      const alone = !lit && !this.stale && !moving;
      if (turns) this.fresh = false;
      this.stale = turns;
      this.draw(alone ? now : undefined);
    } else if (this.asked) {
      this.asked = false;
      shown.tell();
    }
    if (this.raf) return;
    if (moving || lit || this.stale || (this.speed > 0 && (this.lateFrames || now < this.sampleUntil)))
      this.raf = requestAnimationFrame(this.frame);
    else if (this.speed > 0) this.rest((this.flying ? FLOWS : FLOWS - this.since) - EARLY);
  };
  /** Nothing moves but the liquid itself: every frame before its next picture would wake the whole page for nothing. Whatever happens meanwhile wakes it (go). */
  private rest(ms: number): void {
    const up = (): void => {
      if (!this.raf) this.raf = requestAnimationFrame(this.frame);
    };
    clearTimeout(this.nap);
    if (ms < 4) return up();
    this.slept = ms;
    this.nap = setTimeout(up, ms);
  }

  private fit(i: number, w: number, h: number): void {
    const x = this.tex[i]!,
      { gl } = this;
    if (x.w === w && x.h === h) return;
    x.w = w;
    x.h = h;
    gl.bindTexture(gl.TEXTURE_2D, x.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB10_A2, w, h, 0, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, null);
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
  private draw(now?: number): void {
    this.asked = false;
    this.paint();
    shown.tell(now);
  }
  private paint(): void {
    const { gl, canvas, at, is } = this;
    if (this.lost || !this.high || !this.wide) return;
    const sharp = this.soft ? 0.5 : 1,
      k = Math.min(FINE, devicePixelRatio || 1) * sharp,
      W = Math.round(this.wide * k),
      H = Math.round(this.high * k);
    // Together with what is drawn for that place: before that, the last picture would be stretched, and the glass would lie beside its cards.
    canvas.style.height = `${this.high}px`;
    canvas.style.transform = `translate3d(0,${this.top}px,0)`;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
      this.fresh = false;
    }
    const px = Math.min(1, Math.sqrt(65_000 / (W * H))),
      w = Math.max(2, Math.round(W * px)),
      h = Math.max(2, Math.round(H * px)),
      sw = Math.max(2, w >> 2),
      sh = Math.max(2, h >> 2);
    for (const i of NEAR) this.fit(i, w, h);
    for (const i of [...FROST, WET]) this.fit(i, sw, sh);
    const full = (): void => {
        gl.bindVertexArray(this.quad);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      from = (i: number, unit = 0): void => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, this.tex[i]!.t);
      },
      into = (i: number): void => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.tex[i]!.f);
        gl.viewport(0, 0, this.tex[i]!.w, this.tex[i]!.h);
      },
      renderFlow = (slot: number, tVal: number): void => {
        gl.useProgram(this.prog.flow);
        gl.disable(gl.BLEND);
        into(NEAR[slot]!);
        gl.uniform4f(at.flow['part']!, 0, this.top, this.wide, this.high);
        pourInto(gl, at.flow, { t: tVal, wide: this.wide, is });
        full();
        gl.useProgram(this.prog.soft);
        gl.uniform1i(at.soft['s']!, 0);
        // Half linear resolution + 2 separable passes at step 1.12 matches the prior 4-pass UV blur radius.
        for (const [a, b, dx, dy] of [
          [NEAR[slot]!, WET, 1.12, 0],
          [WET, FROST[slot]!, 0, 1.12],
        ] as const) {
          from(a);
          into(b);
          gl.uniform2f(at.soft['step']!, dx / sw, dy / sh);
          full();
        }
      };
    const flows = this.speed > 0 && !this.calm && !this.fixed && !this.soft && !this.held,
      late = this.t - this.fromT;
    if (!this.fresh || (flows && this.ahead && (late >= 2 * APART_T || late < 0))) {
      this.fromT = flows ? this.t - APART_T / 4 : this.t;
      renderFlow(this.slot, this.fromT);
      this.fresh = true;
      this.ahead = false;
    } else if (flows && this.ahead && late >= APART_T) {
      this.slot = 1 - this.slot;
      this.fromT += APART_T;
      this.ahead = false;
    }
    if (flows && !this.ahead) {
      renderFlow(1 - this.slot, this.fromT + APART_T);
      this.ahead = true;
    }
    const far = this.ahead ? Math.max(0, Math.min(1, (this.t - this.fromT) / APART_T)) : 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    gl.useProgram(this.prog.ground);
    from(NEAR[this.slot]!, 0);
    from(NEAR[1 - this.slot]!, 1);
    gl.uniform1i(at.ground['s']!, 0);
    gl.uniform1i(at.ground['s2']!, 1);
    gl.uniform1f(at.ground['grain']!, 0.012);
    gl.uniform1f(at.ground['far']!, far);
    gl.uniform3f(at.ground['foot']!, this.top, this.high, this.long);
    gl.uniform3fv(at.ground['base']!, is.subarray(27, 30));
    full();
    const list = [...this.panes.values()].filter(
      (x) => x.on > 0.001 && x.w > 1 && x.h > 1 && x.y + x.h > this.top - 60 && x.y < this.top + this.high + 60,
    );
    if (!list.length) return;
    if (this.data.length < list.length * 13) this.data = new Float32Array(list.length * 26);
    list.forEach((x, i) =>
      this.data.set([x.x * k, (x.y - this.top) * k, x.w * k, x.h * k, ...x.tint, x.r * k, x.dark, x.lift * k, x.edge * k, x.on], i * 13),
    );
    gl.useProgram(this.prog.pane);
    from(NEAR[this.slot]!, 0);
    from(NEAR[1 - this.slot]!, 1);
    from(FROST[this.slot]!, 2);
    from(FROST[1 - this.slot]!, 3);
    gl.uniform1i(at.pane['clear']!, 0);
    gl.uniform1i(at.pane['clear2']!, 1);
    gl.uniform1i(at.pane['frost']!, 2);
    gl.uniform1i(at.pane['frost2']!, 3);
    gl.uniform2f(at.pane['screen']!, W, H);
    gl.uniform3f(at.pane['finger']!, this.finger.x * k, (this.finger.y - this.top) * k, this.finger.on);
    gl.uniform1f(at.pane['k']!, Math.max(1, k * 0.75));
    gl.uniform1f(at.pane['unit']!, k);
    gl.uniform1f(at.pane['far']!, far);
    gl.uniform3fv(at.pane['fill']!, is.subarray(30, 33));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, list.length * 13), gl.DYNAMIC_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.paneVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.length);
  }
}
