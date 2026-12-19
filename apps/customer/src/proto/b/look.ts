/** Appearance for direction B: one background behind the whole workspace, kept in this browser only. */
import { useSyncExternalStore } from 'react';

export type Ground = 'titanium' | 'gallery' | 'moonlight' | 'nocturne' | 'own';
export type Look = { ground: Ground; strength: number; own: string | null };

export const GROUNDS: { id: Ground; name: string; note: string; src: string | null }[] = [
  { id: 'titanium', name: 'Pure Titanium', note: 'No picture', src: null },
  { id: 'gallery', name: 'Storm', note: 'Rembrandt, 1633', src: '/proto-b/gallery.jpg' },
  { id: 'moonlight', name: 'Moonrise', note: 'Friedrich, 1819', src: '/proto-b/moonlight.jpg' },
  { id: 'nocturne', name: 'Nocturne', note: 'Whistler, 1875', src: '/proto-b/nocturne.jpg' },
];

/** The most a picture may show through the frame. Past this, white figures on the rails drop below 4.5:1 over a bright photo. */
export const STRENGTH_CAP = 60;

const KEY = 'intafaced.proto.b.look.v1';
const OWN = 'intafaced.proto.b.photo.v1';
const load = (): Look => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Look>;
    return {
      ground: raw.ground ?? 'titanium',
      strength: Math.min(STRENGTH_CAP, raw.strength ?? 50),
      own: localStorage.getItem(OWN),
    };
  } catch {
    return { ground: 'titanium', strength: 50, own: null };
  }
};
let look = load();
const listeners = new Set<() => void>();
export const getLook = () => look;
export const useLook = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => look,
  );
export function setLook(next: Partial<Look>) {
  look = { ...look, ...next, strength: Math.min(STRENGTH_CAP, Math.max(0, next.strength ?? look.strength)) };
  try {
    localStorage.setItem(KEY, JSON.stringify({ ground: look.ground, strength: look.strength }));
  } catch {}
  for (const l of listeners) l();
}

export const groundSrc = (l: Look) => (l.ground === 'own' ? l.own : (GROUNDS.find((g) => g.id === l.ground)?.src ?? null));

/** Your own photo: shrunk to 2560 px, blurred once and darkened here, then kept in this browser. It is never uploaded. */
export async function takePhoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.filter = `blur(${Math.round(Math.max(w, h) / 240)}px) saturate(110%)`;
  ctx.drawImage(bitmap, 0, 0, w, h);
  ctx.filter = 'none';
  let url = canvas.toDataURL('image/jpeg', 0.8);
  for (let q = 0.7; url.length > 3_000_000 && q > 0.3; q -= 0.1) url = canvas.toDataURL('image/jpeg', q);
  try {
    localStorage.setItem(OWN, url);
  } catch {
    /* too large for this browser's storage: it still shows until the page reloads */
  }
  setLook({ own: url, ground: 'own' });
  return url;
}
