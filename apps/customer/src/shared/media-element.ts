import { useEffect, useRef, useState, type RefObject } from 'react';

export function useObjectUrls<T>(items: readonly T[], toBlob: (item: T) => Blob): string[] {
  const [urls, setUrls] = useState<string[]>([]);
  const latest = useRef(toBlob);
  latest.current = toBlob;
  useEffect(() => {
    const made = items.map((item) => URL.createObjectURL(latest.current(item)));
    setUrls(made);
    return () => made.forEach((url) => URL.revokeObjectURL(url));
  }, [items]);
  return urls;
}

export function useTextTrackModes(media: RefObject<HTMLMediaElement | null>, modes: readonly TextTrackMode[], ready: unknown): void {
  const key = modes.join(',');
  useEffect(() => {
    const node = media.current;
    if (!node) return;
    const wanted = key ? key.split(',') : [];
    for (const [i, track] of Array.from(node.textTracks).entries()) track.mode = (wanted[i] as TextTrackMode | undefined) ?? 'disabled';
  }, [media, key, ready]);
}

export function usePageLeave(onLeave: () => void): void {
  const latest = useRef(onLeave);
  latest.current = onLeave;
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') latest.current();
    };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      latest.current();
    };
  }, []);
}

export function useKeepInView(box: RefObject<HTMLElement | null>, index: number): void {
  useEffect(() => {
    const list = box.current,
      row = list?.children[index] as HTMLElement | undefined;
    if (list && row) list.scrollTop = row.offsetTop - list.offsetTop - list.clientHeight / 3;
  }, [box, index]);
}
