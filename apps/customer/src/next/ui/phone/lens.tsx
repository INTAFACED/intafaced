import { totals, sample } from './measure.ts';
/**
 * The thick edge of glass that floats over letters: the dock and a sheet. What is behind it is blurred by the browser; its edge is a lens, and in it
 * one sees the liquid under the page, bent as by every other pane. So light runs along the dock while the page is thrown, and a sheet's glass
 * grows thicker as it comes up. One small graphics context draws for all of them. It draws when the page or the sheet moves, or the liquid does, and never otherwise.
 */
import { useEffect, useRef, type JSX } from 'react';
import { FLOW, QUAD, pourInto, shown } from './liquid.ts';

const LENS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D s; uniform vec2 size; uniform float r,edge;
float sd(vec2 q,vec2 e,float r){ q=abs(q)-e+r; if(min(q.x,q.y)<=0.) return max(q.x,q.y)-r; return length(q)-r; }
vec3 see(vec2 q){ return textureLod(s,vec2(q.x/size.x,1.-q.y/size.y),0.).rgb; }
float rnd(vec2 q){ return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453); }
// Floating glass lies as dark as every pane, whatever passes under it: only its edge catches the bright folds.
vec3 even(vec3 q){ float m=max(q.r,max(q.g,q.b)); return m>.025?q*((.025+(m-.025)*.30)/m):q; }
void main(){
  vec2 at=vec2(uv.x,1.-uv.y)*size,e=size*.5,p=at-e; float d=sd(p,e,r); if(d>=0.){ o=vec4(0.); return; }
  // In the middle only a breath of the liquid's light comes through.
  float grain=(rnd(gl_FragCoord.xy)-.5)*.008; vec3 far=textureLod(s,uv,4.).rgb*.42; far=even(mix(far,vec3(dot(far,vec3(.3,.5,.2))),.62));
  if(-d>=edge){ far=max(far+grain,0.); o=vec4(far,max(far.r,max(far.g,far.b))); return; }
  // The bending turns a corner in a wider arc than its outline, so that light flows around it instead of breaking there.
  float R=min(max(r,edge*1.5),min(e.x,e.y)); vec2 g=vec2(sd(p+vec2(.6,0.),e,R)-sd(p-vec2(.6,0.),e,R),sd(p+vec2(0.,.6),e,R)-sd(p-vec2(0.,.6),e,R)); g/=max(length(g),1e-4);
  float bev=1.-clamp(-sd(p,e,R)/edge,0.,1.),push=pow(bev,2.2)*edge*3.4;
  vec3 c=vec3(see(at-g*push*.93).r,see(at-g*push).g,see(at-g*push*1.08).b); c.b=max(c.b,c.g*.64); c.r=min(c.r,c.b*.8);
  float face=dot(g,normalize(vec2(-.42,-.90))); c=mix(c,vec3(dot(c,vec3(.3,.5,.2))),.40)*1.25+pow(bev,3.)*(.050*max(face,0.)+.024*max(-face,0.))*vec3(.88,.95,1.);
  float a=.80*smoothstep(.12,.85,bev); c=max(mix(far,c,a)+grain,0.); o=vec4(c,max(a,max(c.r,max(c.g,c.b))));
}`;
/** Points to one px: of what it shows, and of the liquid it looks at. */
const FINE = 1.5,
  SEES = 0.5;

class Bench {
  readonly gl: WebGL2RenderingContext;
  private flow!: WebGLProgram;
  private lens!: WebGLProgram;
  private at!: Record<string, WebGLUniformLocation | null>[];
  private slots = new Map<string, { tex: WebGLTexture; into: WebGLFramebuffer }>();
  lost = false;
  constructor(readonly canvas = document.createElement('canvas')) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      depth: false,
      antialias: false,
      powerPreference: 'low-power',
    });
    if (!gl) throw new Error('no webgl2');
    this.gl = gl;
    this.build();
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.slots.clear();
      this.build();
      shown.tell();
    });
  }
  private build(): void {
    const { gl } = this,
      make = (f: string): WebGLProgram => {
        const p = gl.createProgram();
        for (const [k, src] of [
          [gl.VERTEX_SHADER, QUAD],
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
    this.flow = make(FLOW);
    this.lens = make(LENS);
    this.at = [
      [this.flow, 'part', 'wide', 't', 'hue', 'upto', 'ink', 'base'],
      [this.lens, 's', 'size', 'r', 'edge'],
    ].map(([p, ...n]) => Object.fromEntries((n as string[]).map((x) => [x, gl.getUniformLocation(p as WebGLProgram, x)])));
    const v = gl.createVertexArray();
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }
  /** Draws the glass of one box into its own canvas. `x`, `y`: where the box lies on the page. `low`: how far it goes on below what is seen, for a sheet that stands on the edge of the screen. */
  draw(to: HTMLCanvasElement, x: number, y: number, w: number, h: number, r: number, edge: number, low: number): void {
    const { gl, canvas, at } = this,
      l = shown.liquid;
    if (this.lost || !l || w < 4 || h < 4) return;
    totals.lens++;
    const start = performance.now();
    const W = Math.round(w * FINE),
      H = Math.round(h * FINE),
      high = h + low;
    if (canvas.width < W || canvas.height < H) {
      canvas.width = Math.max(canvas.width, W);
      canvas.height = Math.max(canvas.height, H);
    }
    const tw = Math.max(8, Math.round(w * SEES)),
      th = Math.max(8, Math.round(high * SEES)),
      key = `${tw}x${th}`;
    gl.activeTexture(gl.TEXTURE0);
    let slot = this.slots.get(key);
    if (slot) {
      // refresh LRU order
      this.slots.delete(key);
      this.slots.set(key, slot);
      gl.bindTexture(gl.TEXTURE_2D, slot.tex);
    } else {
      if (this.slots.size >= 4) {
        const oldest = this.slots.keys().next().value!;
        const drop = this.slots.get(oldest)!;
        this.slots.delete(oldest);
        gl.deleteFramebuffer(drop.into);
        gl.deleteTexture(drop.tex);
      }
      const tex = gl.createTexture(),
        into = gl.createFramebuffer();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        // The shader samples levels zero and four only.
        [gl.TEXTURE_MAX_LEVEL, 4],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ] as const)
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.bindFramebuffer(gl.FRAMEBUFFER, into);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      slot = { tex, into };
      this.slots.set(key, slot);
    }
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, slot.into);
    gl.viewport(0, 0, tw, th);
    gl.useProgram(this.flow);
    gl.uniform4f(at[0]!['part']!, x, y, w, high);
    pourInto(gl, at[0]!, l.moment());
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.generateMipmap(gl.TEXTURE_2D);
    // The box lies at the top left of the canvas, whose size only ever grows: another box doesn't make it start again.
    const HH = Math.round(high * FINE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, canvas.height - HH, W, HH);
    gl.useProgram(this.lens);
    gl.uniform1i(at[1]!['s']!, 0);
    gl.uniform2f(at[1]!['size']!, w, high);
    gl.uniform1f(at[1]!['r']!, r);
    gl.uniform1f(at[1]!['edge']!, edge);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (to.width !== W || to.height !== H) {
      to.width = W;
      to.height = H;
    }
    const g = to.getContext('2d')!;
    g.globalCompositeOperation = 'copy';
    const copy = performance.now();
    g.drawImage(canvas, 0, 0, W, H, 0, 0, W, H);
    totals.copyMs += performance.now() - copy;
    totals.lensMs += performance.now() - start;
  }
}
let bench: Bench | null | undefined;
const work = (): Bench | null => {
  if (bench === undefined)
    try {
      bench = new Bench();
    } catch {
      bench = null;
    }
  return bench;
};
/** How far what is seen of a sheet goes on below the screen when it stands on its edge. */
const LOW = 60;

/** Lies in a floating box, above its blur and below its letters. */
export function Lens({ edge = 13, sheet = false }: { edge?: number; sheet?: boolean }): JSX.Element {
  const ink = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ink.current!,
      box = el.parentElement!;
    let raf = 0,
      until = 0,
      seen = '',
      b = box.getBoundingClientRect(),
      r = 0,
      low = 0,
      fresh = true,
      styleDirty = true,
      looked = 0,
      last = 0,
      rest = 0;
    const readRadius = (): void => {
      styleDirty = false;
      const s = getComputedStyle(box);
      if (sheet && getComputedStyle(box, '::before').getPropertyValue('backdrop-filter').includes('blur')) totals.sheetBlur++;
      r = parseFloat(s.borderTopLeftRadius) || 0;
      low = parseFloat(s.borderBottomLeftRadius) ? 0 : LOW;
    };
    const draw = (now: number): void => {
      raf = 0;
      sample(now);
      totals.lensFrames++;
      const readStart = performance.now();
      const gap = now - last;
      last = now;
      // The page being thrown doesn't move the box: it is measured only when something may have moved it.
      if (fresh || now < until || now - looked > 250) {
        fresh = false;
        looked = now;
        b = box.getBoundingClientRect();
        if (styleDirty) readRadius();
      }
      totals.lensReadMs += performance.now() - readStart;
      // Where a device can't keep up, the light in the glass skips pictures before the page does. The last one is always drawn.
      if (!sheet && gap > 40 && gap < 400 && rest < 2) {
        rest++;
        next();
        return;
      }
      rest = 0;
      if (b.width && b.bottom > 0 && b.top < innerHeight && !box.inert) {
        // How far a sheet has come up says how thick its glass is, and a low box is a thinner piece of it.
        const up = sheet ? Math.max(0, Math.min(1, (innerHeight - b.top) / b.height)) : 1,
          at = `${b.x},${b.y},${b.width},${b.height},${shown.scroll},${shown.liquid?.moment().t}`;
        if (at !== seen) {
          if (sheet) totals.lensSheet++;
          else totals.lensDock++;
          seen = at;
          work()?.draw(el, b.x, b.y + shown.scroll, b.width, b.height, r, Math.min(edge, b.height * 0.16) * (0.35 + 0.65 * up), low);
        }
      }
      if (now < until) next();
    };
    const next = (): void => {
        raf ||= requestAnimationFrame(draw);
      },
      moved = (): void => {
        fresh = true;
        next();
      },
      resized = (): void => {
        styleDirty = true;
        moved();
      },
      move = (ms: number): void => {
        until = Math.max(until, performance.now() + ms);
        moved();
      };
    // It moves by the page's own rules or under a finger: both say when they begin. When it has arrived it is drawn once more, however slow the device was on the way.
    const runs = (e: TransitionEvent): void => {
        if (e.target === box) move(e.type === 'transitionrun' ? 800 : 0);
      },
      touch = (): void => {
        if (sheet) move(60_000);
      },
      lift = (): void => {
        until = 0;
        move(800);
      };
    const o = new ResizeObserver(resized);
    o.observe(box);
    shown.heard.add(next);
    addEventListener('resize', resized);
    for (const k of ['transitionrun', 'transitionend', 'transitioncancel'] as const) box.addEventListener(k, runs);
    box.addEventListener('touchstart', touch, { passive: true });
    box.addEventListener('touchend', lift);
    box.addEventListener('touchcancel', lift);
    move(700);
    return () => {
      cancelAnimationFrame(raf);
      o.disconnect();
      shown.heard.delete(next);
      removeEventListener('resize', resized);
      for (const k of ['transitionrun', 'transitionend', 'transitioncancel'] as const) box.removeEventListener(k, runs);
      box.removeEventListener('touchstart', touch);
      box.removeEventListener('touchend', lift);
      box.removeEventListener('touchcancel', lift);
    };
  }, [edge, sheet]);
  return <canvas ref={ink} className="lensed" aria-hidden />;
}
