import { useSyncExternalStore } from 'react';

export type CuratedLookId = 'pure-titanium' | 'obsidian-nocturne' | 'alpine-dusk' | 'liquid-mercury' | 'custom';

export type CuratedLook = {
  id: Exclude<CuratedLookId, 'custom'>;
  name: string;
  subtitle: string;
  url: string | null;
  swatch: string;
  accentTint: string;
};

export const CURATED_LOOKS: readonly CuratedLook[] = [
  {
    id: 'pure-titanium',
    name: 'Pure Titanium',
    subtitle: 'Machined dark metal, zero image',
    url: null,
    swatch: 'linear-gradient(135deg, #1d2026 0%, #0d0f13 55%, #07080a 100%)',
    accentTint: 'rgba(180, 195, 215, 0.06)',
  },
  {
    id: 'obsidian-nocturne',
    name: 'Obsidian Nocturne',
    subtitle: 'Dark gallery oil chiaroscuro',
    url: '/terminal-bg/obsidian-nocturne.jpg',
    swatch: 'linear-gradient(135deg, #3c2a1e 0%, #161822 60%, #090a0d 100%)',
    accentTint: 'rgba(196, 146, 98, 0.08)',
  },
  {
    id: 'alpine-dusk',
    name: 'Alpine Dusk',
    subtitle: 'Midnight ridge & slate mist',
    url: '/terminal-bg/alpine-dusk.jpg',
    swatch: 'linear-gradient(135deg, #1e353b 0%, #101820 55%, #07090d 100%)',
    accentTint: 'rgba(92, 168, 174, 0.08)',
  },
  {
    id: 'liquid-mercury',
    name: 'Liquid Mercury',
    subtitle: 'Sculpted dark titanium silk',
    url: '/terminal-bg/liquid-mercury.jpg',
    swatch: 'linear-gradient(135deg, #2d323c 0%, #15181f 55%, #08090c 100%)',
    accentTint: 'rgba(176, 188, 206, 0.07)',
  },
];

export const MAX_BG_STRENGTH = 35;
export const DEFAULT_BG_STRENGTH = 30;

export type AppearanceState = {
  look: CuratedLookId;
  /** Percentage 0..35 controlling wallpaper visibility in outer frame & glass chrome. */
  strength: number;
  customUrl: string | null;
  customName: string | null;
  reducedTransparency: boolean;
  reducedMotion: boolean;
};

const STORAGE_KEY = 'intafaced.terminal.appearance.v1';

function readMedia(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(query).matches;
}

function loadInitial(): AppearanceState {
  const reducedTransparency = readMedia('(prefers-reduced-transparency: reduce)');
  const reducedMotion = readMedia('(prefers-reduced-motion: reduce)');
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppearanceState>;
      const look: CuratedLookId =
        parsed.look === 'obsidian-nocturne' ||
        parsed.look === 'alpine-dusk' ||
        parsed.look === 'liquid-mercury' ||
        (parsed.look === 'custom' && typeof parsed.customUrl === 'string' && parsed.customUrl.startsWith('data:image/'))
          ? parsed.look
          : 'pure-titanium';
      const strength =
        typeof parsed.strength === 'number' && Number.isFinite(parsed.strength)
          ? Math.max(0, Math.min(MAX_BG_STRENGTH, Math.round(parsed.strength)))
          : DEFAULT_BG_STRENGTH;
      return {
        look,
        strength,
        customUrl: typeof parsed.customUrl === 'string' && parsed.customUrl.startsWith('data:image/') ? parsed.customUrl : null,
        customName: typeof parsed.customName === 'string' ? parsed.customName : null,
        reducedTransparency,
        reducedMotion,
      };
    }
  } catch {}
  return {
    look: 'pure-titanium',
    strength: DEFAULT_BG_STRENGTH,
    customUrl: null,
    customName: null,
    reducedTransparency,
    reducedMotion,
  };
}

let state: AppearanceState = loadInitial();
const listeners = new Set<() => void>();

function persist(next: AppearanceState) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        look: next.look,
        strength: next.strength,
        customUrl: next.customUrl,
        customName: next.customName,
      }),
    );
  } catch {}
}

function emit() {
  for (const listener of listeners) listener();
}

export function getAppearance(): AppearanceState {
  return state;
}

export function useAppearance(): AppearanceState {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, getAppearance);
}

export function setLook(look: CuratedLookId) {
  if (look === 'custom' && !state.customUrl) return;
  const nextStrength = look !== 'pure-titanium' && state.strength === 0 ? DEFAULT_BG_STRENGTH : state.strength;
  state = { ...state, look, strength: nextStrength };
  persist(state);
  emit();
}

export function setBgStrength(strength: number) {
  const clamped = Math.max(0, Math.min(MAX_BG_STRENGTH, Math.round(strength)));
  if (clamped === state.strength) return;
  state = { ...state, strength: clamped };
  persist(state);
  emit();
}

/**
 * Loads a local image file strictly inside the browser (never uploaded to any server),
 * downsamples to <= 1920px JPEG to strip EXIF and keep GPU/localStorage lean, and activates it.
 */
export async function uploadLocalBackground(file: File): Promise<void> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });

  const cleanDataUrl = await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1920;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(dataUrl);
      ctx.drawImage(img, 0, 0, w, h);
      try {
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });

  state = {
    ...state,
    look: 'custom',
    customUrl: cleanDataUrl,
    customName: file.name.slice(0, 40),
    strength: state.strength === 0 ? DEFAULT_BG_STRENGTH : state.strength,
  };
  persist(state);
  emit();
}

export function clearCustomBackground() {
  state = {
    ...state,
    look: state.look === 'custom' ? 'pure-titanium' : state.look,
    customUrl: null,
    customName: null,
  };
  persist(state);
  emit();
}

export function activeBackgroundUrl(a: AppearanceState): string | null {
  if (a.reducedTransparency || a.look === 'pure-titanium' || a.strength <= 0) return null;
  if (a.look === 'custom') return a.customUrl;
  return CURATED_LOOKS.find((l) => l.id === a.look)?.url ?? null;
}

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const mqTrans = window.matchMedia('(prefers-reduced-transparency: reduce)');
  const mqMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const sync = () => {
    const rt = mqTrans.matches;
    const rm = mqMotion.matches;
    if (rt !== state.reducedTransparency || rm !== state.reducedMotion) {
      state = { ...state, reducedTransparency: rt, reducedMotion: rm };
      emit();
    }
  };
  mqTrans.addEventListener?.('change', sync);
  mqMotion.addEventListener?.('change', sync);
}
