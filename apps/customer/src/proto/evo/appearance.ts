/**
 * Looks: Pure Titanium by default, three curated dark backgrounds and a photo of your own. The photo is shrunk,
 * blurred once and kept in this browser only (localStorage); it is never uploaded anywhere.
 */
import { useSyncExternalStore } from 'react';

export type LookId = 'titanium' | 'silk' | 'alpine' | 'oil' | 'own';
export const LOOKS: readonly { id: LookId; name: string; src: string | null }[] = [
  { id: 'titanium', name: 'Pure Titanium', src: null },
  { id: 'silk', name: 'Obsidian Silk', src: '/evo/obsidian-silk.jpg' },
  { id: 'alpine', name: 'Alpine Dusk', src: '/evo/alpine-dusk.jpg' },
  { id: 'oil', name: 'Gallery Oil', src: '/evo/gallery-oil.jpg' },
];

type State = { look: LookId; strength: number; own: string | null; ownBright: number };
const KEY = 'evo.look.v1';
const OWN_KEY = 'evo.look.own.v1';

/**
 * Strength 0–100 maps to how much of the picture shows through the veil, and how far the panels open to it (at most
 * 40%). Panels stay dark enough at the cap that text keeps 4.5:1; a bright photo of your own is shown less.
 */
export const MAX_SHOW = 0.72;

function load(): State {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<State>;
    return {
      look: raw.look ?? 'titanium',
      strength: raw.strength ?? 60,
      own: localStorage.getItem(OWN_KEY),
      ownBright: raw.ownBright ?? 0,
    };
  } catch {
    return { look: 'titanium', strength: 60, own: null, ownBright: 0 };
  }
}

let state: State = typeof window === 'undefined' ? { look: 'titanium', strength: 60, own: null, ownBright: 0 } : load();
const listeners = new Set<() => void>();
const save = () => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ look: state.look, strength: state.strength, ownBright: state.ownBright }));
  } catch {
    /* private window: the look holds for this visit */
  }
};
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  save();
  for (const l of listeners) l();
};
export const useLook = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => state,
  );
export const setLook = (look: LookId) => set({ look });
export const setStrength = (strength: number) => set({ strength: Math.max(0, Math.min(100, Math.round(strength))) });
export const lookSrc = (s: State) => (s.look === 'own' ? s.own : (LOOKS.find((l) => l.id === s.look)?.src ?? null));

/** How much of the picture shows: a bright photo shows less at the same strength. */
export const showOf = (s: State) => {
  if (s.look === 'titanium') return 0;
  const base = (s.strength / 100) * MAX_SHOW;
  return s.look === 'own' ? base * (1 - Math.min(0.5, s.ownBright * 0.6)) : base;
};

export async function takePhoto(file: File): Promise<string | null> {
  if (!file.type.startsWith('image/')) return 'That file is not a picture.';
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.filter = 'blur(14px) saturate(115%)';
    ctx.drawImage(img, -20, -20, w + 40, h + 40);
    const px = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4 * 64) sum += (0.2126 * px[i]! + 0.7152 * px[i + 1]! + 0.0722 * px[i + 2]!) / 255;
    const bright = sum / (px.length / (4 * 64));
    const data = canvas.toDataURL('image/jpeg', 0.84);
    try {
      localStorage.setItem(OWN_KEY, data);
    } catch {
      return 'This browser has no room to keep the picture. Try a smaller one.';
    }
    set({ own: data, look: 'own', ownBright: bright });
    return null;
  } catch {
    return 'That picture could not be read.';
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function forgetPhoto() {
  try {
    localStorage.removeItem(OWN_KEY);
  } catch {
    /* nothing kept */
  }
  set({ own: null, look: state.look === 'own' ? 'titanium' : state.look, ownBright: 0 });
}
