/** The phone and the desktop share the colour and graphics checks. Each draws its own background. */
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

const SOFTWARE_GPU = /SwiftShader|llvmpipe|Software|Basic Render/i;
export interface RendererContext {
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
