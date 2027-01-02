/** What the line of the Pay room is handed from a form. It hears it at once, or as soon as it stands there, and nobody keeps it. */
let kept: string | null = null,
  hears: ((text: string) => void) | null = null;
export function tellLine(text: string): void {
  if (hears) hears(text);
  else kept = text;
}
export function onTold(hear: (text: string) => void): () => void {
  const was = kept;
  kept = null;
  hears = hear;
  if (was !== null) hear(was);
  return () => {
    if (hears === hear) hears = null;
  };
}
