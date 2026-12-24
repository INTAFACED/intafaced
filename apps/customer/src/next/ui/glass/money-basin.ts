/**
 * The liquid money lies in, drawn over the glass and under the letters. A vessel holds its layers, the largest at the bottom. At its left wall every
 * layer is as thick as its amount is; towards the right the layers spread, so that each of them ends in the line that names it. What is held (behind
 * a trade, for an order) stands still like ice, what can leave is liquid.
 */
import { away, onAway } from '../../base/windows.ts';

export type Rgb = readonly [r: number, g: number, b: number];
export interface Layer {
  id: string;
  rgb: Rgb;
  /** Its thickness in px: true at the left wall, spread at the right. */ a: number;
  b: number;
  held?: boolean;
  /** Not there yet, or about to leave. */ ghost?: boolean;
}
export interface Body {
  layers: readonly Layer[];
  /** Where the spreading begins and ends, in px from the left wall. */ fan: readonly [number, number];
  hot: string | null;
}

const VERT = `#version 300 es
in vec2 a; uniform vec4 box; uniform vec2 screen; out vec2 p; void main(){ vec2 u=a*.5+.5; p=u*box.zw; vec2 q=box.xy+p; gl_Position=vec4(q.x/screen.x*2.-1.,1.-q.y/screen.y*2.,0.,1.); }`;
const HELP = `
float sd(vec2 q,vec2 e,float r){ q=abs(q)-e+r; float m=min(max(q.x,q.y),0.); q=max(q,0.); return m+pow(pow(q.x,2.5)+pow(q.y,2.5),.4)-r; }`;
const BODY = `#version 300 es
precision highp float; in vec2 p; out vec4 o; uniform vec4 box; uniform float r,k,t,amp,on,hot; uniform vec2 fan; uniform int n; uniform vec3 col[24]; uniform vec4 cut[24];
${HELP}
vec3 md(vec3 x){return x-floor(x*(1./289.))*289.;} vec2 md(vec2 x){return x-floor(x*(1./289.))*289.;} vec3 pm(vec3 x){return md(((x*34.)+1.)*x);}
float sn(vec2 v){ const vec4 C=vec4(.211324865405187,.366025403784439,-.577350269189626,.024390243902439); vec2 i=floor(v+dot(v,C.yy)),x0=v-i+dot(i,C.xx); vec2 i1=(x0.x>x0.y)?vec2(1.,0.):vec2(0.,1.); vec4 x12=x0.xyxy+C.xxzz; x12.xy-=i1; i=md(i);
  vec3 q=pm(pm(i.y+vec3(0.,i1.y,1.))+i.x+vec3(0.,i1.x,1.)); vec3 m=max(.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.); m=m*m; m=m*m; vec3 x=2.*fract(q*C.www)-1.,h=abs(x)-.5,ox=floor(x+.5),a0=x-ox; m*=1.79284291400159-.85373472095314*(a0*a0+h*h);
  vec3 g; g.x=a0.x*x0.x+h.x*x0.y; g.yz=a0.yz*x12.xz+h.yz*x12.yw; return 130.*dot(m,g); }
float wave(float x,float i){ return sin(x*.0105+t*1.2+i*1.9)*.62+sin(x*.0235-t*1.7+i*.8)*.38; }
void main(){
  vec2 size=box.zw,e=size*.5; float d=sd(p-e,e,r),in_=smoothstep(.55*k,-.55*k,d); if(in_<=0.||n==0) discard;
  float y=size.y-p.y,f=smoothstep(fan.x,fan.y,p.x),low=0.,was=0.; vec3 c=vec3(0.); float a=0.,line=0.,top=0.;
  for(int i=0;i<n;i++){
    float b=mix(cut[i].x,cut[i].y,f),th=max(b-was,0.),next=i+1<n?mix(cut[i+1].x,cut[i+1].y,f)-b:40.; float edge=b+wave(p.x,float(i))*amp*(1.-cut[i].z)*min(1.,min(th,next)/16.);
    float s=clamp(min(th,next)*.05,.55*k,2.2),in1=smoothstep(low-s,low+s,y)*(1.-smoothstep(edge-s,edge+s,y)); if(i==0) in1=1.-smoothstep(edge-s,edge+s,y); in1*=smoothstep(.1,1.,th);
    float q=clamp((edge-y)/max(edge-low,1.),0.,1.); vec3 cc=col[i]*mix(1.16,.70,q); if(cut[i].z>.5) cc=mix(cc,vec3(dot(cc,vec3(.33))),.30)*.88;
    float al=cut[i].w>.5?.62+.07*sin(p.x*.021-t*2.2+y*.03):1.; if(hot>=0.) cc*=abs(hot-float(i))<.5?1.32:.62;
    c+=cc*in1*al; a+=in1*al; line+=exp(-pow((y-edge+.6*k)/(.75*k),2.))*(i==n-1?1.:.34)*smoothstep(.6,3.,th); low=edge; was=b; top=edge;
  }
  float deep=clamp((top-y)/max(top,1.),0.,1.); float fold=sn(vec2(p.x*.0021+t*.05,p.y*.0046)+.5*sn(p*.0031+t*.06)); float silk=pow(max(0.,sin(fold*3.1+p.x*.004)),5.);
  c*=1.+.10*fold; c*=mix(1.05,.80,deep); c+=c*silk*.13; c+=c*exp(-(top-y)/7.)*.40*step(y,top);
  float wall=exp(-max(-d,0.)/7.); c*=1.+.22*wall;
  float fade=mix(1.,.24,smoothstep(0.,fan.y*1.05,p.x)); float al=a*(.20+.76*fade); vec3 lit=c*fade+c*.16;
  float g=line*mix(.50,.13,smoothstep(0.,fan.y*1.3,p.x)); lit+=vec3(.80,.90,1.)*g*.55; al=max(al,g*.55);
  o=vec4(lit*in_*on,clamp(al,0.,1.)*in_*on*.86);
}`;

interface Kept {
  box: [number, number, number, number];
  on: number;
  now: Body;
  r: number;
  cur: Map<string, Layer>;
  order: string[];
  stirred: number;
}
const INSET = 4;
/** So long the liquid goes on after the last thing that stirred it, in ms. Then it comes to rest, and a picture that rests isn't drawn. */
const AFTER = 2600;

export class Basin {
  private readonly gl: WebGL2RenderingContext;
  private readonly body: WebGLProgram;
  private readonly at = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  private readonly bodies = new Map<HTMLElement, Kept>();
  private raf = 0;
  private sleep = 0;
  private last = 0;
  private drawn = 0;
  private asked = 0;
  private busy = 0;
  private until = 0;
  private stale = true;
  private closed = false;
  private readonly o: ResizeObserver;
  private readonly offAway: () => void;
  /** Its own time in seconds, and how fast that runs: 0 while the liquid rests. */ private clock = performance.now() / 1000;
  private pace = 1;
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly seed = new URLSearchParams(location.search).get('t');
  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) throw new Error('no webgl2');
    this.gl = gl;
    const make = (f: string): WebGLProgram => {
      const p = gl.createProgram();
      for (const [k, src] of [
        [gl.VERTEX_SHADER, VERT],
        [gl.FRAGMENT_SHADER, f],
      ] as const) {
        const s = gl.createShader(k)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
        gl.attachShader(p, s);
      }
      gl.bindAttribLocation(p, 0, 'a');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
      this.at.set(p, new Map());
      return p;
    };
    this.body = make(BODY);
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.o = new ResizeObserver(() => this.wake(500));
    this.o.observe(canvas);
    this.offAway = onAway(this.next);
    this.wake(1600);
  }
  close(): void {
    this.closed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.sleep);
    this.offAway();
    this.o.disconnect();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  /** For that long every picture is drawn, and the glass is measured at each. */
  wake(ms = 900): void {
    this.busy = Math.max(this.busy, performance.now() + ms);
    this.until = Math.max(this.until, this.busy + AFTER);
    this.next();
  }
  private next = (): void => {
    if (this.raf || this.closed || away()) return;
    clearTimeout(this.sleep);
    this.raf = requestAnimationFrame(this.frame);
  };
  private again(): void {
    this.stale = true;
    this.next();
  }
  pour(el: HTMLElement, r: number, now: Body): void {
    const k = this.bodies.get(el);
    if (!k) {
      this.o.observe(el);
      this.bodies.set(el, {
        box: [0, 0, 0, 0],
        on: 0,
        now,
        r,
        cur: new Map(),
        order: now.layers.map((x) => x.id),
        stirred: performance.now(),
      });
      this.wake(1600);
      return;
    }
    const was = new Map(k.now.layers.map((x) => [x.id, x])),
      far = now.layers.reduce((n, x) => Math.max(n, Math.abs(x.a - (was.get(x.id)?.a ?? 0))), 0),
      off = now.layers.reduce((n, x) => {
        const c = k.cur.get(x.id);
        return Math.max(n, Math.abs(x.a - (c?.a ?? 0)), Math.abs(x.b - (c?.b ?? 0)));
      }, 0);
    if (far > 1.5 || now.layers.length !== k.now.layers.length) {
      k.stirred = performance.now();
      this.wake(2200);
    } else if (k.now.hot !== now.hot) this.wake(500);
    // A price that moves a layer by less than a third of a px moves nothing one can see.
    else if (
      off > 0.3 ||
      now.layers.some((x, n) => {
        const w = k.now.layers[n]!;
        return w.id !== x.id || w.held !== x.held || w.ghost !== x.ghost || w.rgb.some((v, i) => v !== x.rgb[i]);
      })
    )
      this.again();
    else if (now.fan.every((v, i) => v === k.now.fan[i])) return;
    // What is gone sinks away where it stood.
    const next = now.layers.map((x) => x.id);
    k.order.forEach((id, i) => {
      if (!next.includes(id) && k.cur.has(id)) next.splice(Math.min(i, next.length), 0, id);
    });
    k.order = next;
    k.now = now;
  }
  drop(el: HTMLElement): void {
    this.bodies.delete(el);
    this.o.unobserve(el);
    this.wake(200);
  }
  /** Where the glass stands. True when some of it moved. */
  private measure(): boolean {
    let moved = false;
    const c = this.canvas.getBoundingClientRect(),
      z = c.width ? this.canvas.clientWidth / c.width : 1;
    for (const [el, k] of this.bodies) {
      const b = el.getBoundingClientRect(),
        i = INSET;
      const box: Kept['box'] = [(b.x - c.x) * z + i, (b.y - c.y) * z + i, b.width * z - 2 * i, b.height * z - 2 * i],
        on = Number(getComputedStyle(el).getPropertyValue('--on') || 1);
      if (on !== k.on || box.some((v, j) => v !== k.box[j])) moved = true;
      k.box = box;
      k.on = on;
    }
    return moved;
  }
  private frame = (now: number): void => {
    this.raf = 0;
    if (away()) return;
    const busy = now < this.busy;
    if (busy && now - this.drawn < 12) {
      this.next();
      return;
    }
    // It lives while an amount stands in the form and for a little while after anything stirred it. Then it slows to a stand.
    const fixed = this.still || this.seed !== null,
      lively = !fixed && (now < this.until || [...this.bodies.values()].some((k) => k.now.layers.some((x) => x.ghost)));
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.pace = fixed ? 0 : Math.max(0, Math.min(1, this.pace + (lively ? dt / 0.4 : -dt / 1.6)));
    this.clock += dt * this.pace;
    if (busy || now - this.asked > 900) {
      this.asked = now;
      if (this.measure()) this.stale = true;
    }
    if (busy || this.pace || this.stale) {
      this.stale = false;
      this.drawn = now;
      this.draw(now, dt || 0.016, busy);
    }
    if (now < this.busy) this.next();
    else {
      clearTimeout(this.sleep);
      this.sleep = window.setTimeout(this.next, this.pace || lively ? 32 : 1000);
    }
  };
  private u(p: WebGLProgram, n: string): WebGLUniformLocation | null {
    const m = this.at.get(p)!;
    let l = m.get(n);
    if (l === undefined) m.set(n, (l = this.gl.getUniformLocation(p, n)));
    return l;
  }
  private draw(now: number, dt: number, busy: boolean): void {
    const { gl, canvas } = this,
      z = Math.min(2, devicePixelRatio || 1),
      W = Math.round(canvas.clientWidth * z),
      H = Math.round(canvas.clientHeight * z);
    if (!W || !H) return;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const t = this.seed !== null ? Number(this.seed) : this.still ? 3 : this.clock,
      f = this.still ? 1 : 1 - Math.exp(-dt * 6.5);
    const start = (p: WebGLProgram, k: Kept, r: number): void => {
      gl.useProgram(p);
      gl.uniform2f(this.u(p, 'screen'), canvas.clientWidth, canvas.clientHeight);
      gl.uniform4f(this.u(p, 'box'), ...k.box);
      gl.uniform1f(this.u(p, 'r'), Math.max(1, Math.min(r, k.box[2] / 2, k.box[3] / 2)));
      gl.uniform1f(this.u(p, 'k'), 1 / z);
      gl.uniform1f(this.u(p, 't'), t);
      gl.uniform1f(this.u(p, 'on'), k.on);
    };
    for (const k of this.bodies.values()) {
      if (k.box[2] < 2 || k.on <= 0) continue;
      const col = new Float32Array(72),
        cut = new Float32Array(96),
        want = new Map(k.now.layers.map((x) => [x.id, x]));
      let n = 0,
        a = 0,
        b = 0,
        hot = -1;
      for (const id of k.order.slice()) {
        const w = want.get(id),
          c = k.cur.get(id) ?? { ...w!, a: 0, b: 0 };
        if (!w && c.a < 0.3) {
          k.cur.delete(id);
          k.order = k.order.filter((x) => x !== id);
          continue;
        }
        const off = Math.abs(c.a - (w?.a ?? 0)) + Math.abs(c.b - (w?.b ?? 0)),
          g = w && !busy && off < 2 ? 1 : f;
        if (g < 1 && off > 0.12) this.wake(120);
        const nx: Layer = { ...(w ?? c), a: c.a + ((w?.a ?? 0) - c.a) * g, b: c.b + ((w?.b ?? 0) - c.b) * g };
        k.cur.set(id, nx);
        if (n >= 24) continue;
        a += nx.a;
        b += nx.b;
        col.set(nx.rgb, n * 3);
        cut.set([a, b, nx.held ? 1 : 0, nx.ghost ? 1 : 0], n * 4);
        if (id === k.now.hot) hot = n;
        n++;
      }
      const p = this.body;
      start(p, k, k.r - INSET);
      gl.uniform1f(this.u(p, 'amp'), this.still ? 0.6 : 1.3 + 5 * Math.exp(-(now - k.stirred) / 700));
      gl.uniform1f(this.u(p, 'hot'), hot);
      gl.uniform2f(this.u(p, 'fan'), ...(k.now.fan as [number, number]));
      gl.uniform1i(this.u(p, 'n'), n);
      gl.uniform3fv(this.u(p, 'col'), col);
      gl.uniform4fv(this.u(p, 'cut'), cut);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
}

/** The same amounts, spread so that each has room for its line. Those that have the room already keep their own thickness as far as possible. */
export function spread(own: readonly number[], least: number): number[] {
  const level = own.reduce((a, b) => a + b, 0);
  if (!own.length || !level) return [...own];
  const min = Math.min(least, level / own.length),
    low = new Set<number>();
  for (;;) {
    const room = level - low.size * min,
      rest = own.reduce((n, v, i) => (low.has(i) ? n : n + v), 0),
      more = own.findIndex((v, i) => !low.has(i) && (v / (rest || 1)) * room < min - 1e-9);
    if (more < 0) return own.map((v, i) => (low.has(i) ? min : (v / (rest || 1)) * room));
    low.add(more);
  }
}
/** A coin's own colour, deeper and a little greyer: a lot of it lies behind small letters. */
export const rgb = (hex: string, much = 0.86, grey = 0.2): Rgb => {
  const c = (i: number): number => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 1.35,
    l = c(1) * 0.3 + c(3) * 0.59 + c(5) * 0.11,
    one = (v: number): number => (v + (l - v) * grey) * much;
  return [one(c(1)), one(c(3)), one(c(5))];
};
