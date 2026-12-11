import { parseRequestLink, requestPath } from './personal-model';

export type ScanRefusal =
  'scan.camera_denied' | 'scan.camera_unavailable' | 'scan.not_image' | 'scan.image_too_large' | 'scan.unreadable' | 'scan.not_pay_code';

export class ScanError extends Error {
  constructor(readonly code: ScanRefusal) {
    super(code);
    this.name = 'ScanError';
  }
}

const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const READ_SIDE = 1600;

export function payTarget(text: string, origin: string): string {
  try {
    new URL(text.trim());
  } catch {
    throw new ScanError('scan.not_pay_code');
  }
  const request = parseRequestLink(text, origin);
  if (!request) throw new ScanError('scan.not_pay_code');
  return requestPath(request);
}

type Detector = { detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>> };
type DetectorClass = {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
};

let detector: Promise<Detector | null> | null = null;
let canvas: HTMLCanvasElement | null = null;

function browserDetector(): Promise<Detector | null> {
  detector ??= (async () => {
    const Barcode = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
    if (!Barcode) return null;
    try {
      return (await Barcode.getSupportedFormats()).includes('qr_code') ? new Barcode({ formats: ['qr_code'] }) : null;
    } catch {
      return null;
    }
  })();
  return detector;
}

let pixelReader: Promise<typeof import('jsqr').default> | undefined;

export async function readCode(source: CanvasImageSource, width: number, height: number): Promise<string | null> {
  const browser = await browserDetector();
  if (browser) {
    try {
      const [found] = await browser.detect(source);
      if (found?.rawValue) return found.rawValue;
    } catch {
    }
  }
  const scale = Math.min(1, READ_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  canvas ??= document.createElement('canvas');
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(source, 0, 0, w, h);
  const { data } = context.getImageData(0, 0, w, h);
  pixelReader ??= import('jsqr').then((m) => m.default);
  const jsQR = await pixelReader;
  return jsQR(data, w, h)?.data ?? null;
}

export async function scanImage(file: Blob, origin: string): Promise<string> {
  if (file.type !== '' && !file.type.startsWith('image/')) throw new ScanError('scan.not_image');
  if (file.size > IMAGE_MAX_BYTES) throw new ScanError('scan.image_too_large');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ScanError('scan.unreadable');
  }
  try {
    const text = await readCode(bitmap, bitmap.width, bitmap.height);
    if (!text) throw new ScanError('scan.unreadable');
    return payTarget(text, origin);
  } finally {
    bitmap.close();
  }
}

export function cameraRefusal(err: unknown): ScanRefusal {
  const name = err instanceof Error || err instanceof DOMException ? err.name : '';
  return name === 'NotAllowedError' || name === 'SecurityError' ? 'scan.camera_denied' : 'scan.camera_unavailable';
}
