// The browser contexts each journey file opened, so the file after it starts with none of them left open.
export function makeFileContexts() {
  const owners = new WeakMap();
  const open = new Set();
  return {
    opened(context, file) {
      if (!file || owners.has(context)) return;
      owners.set(context, file);
      open.add(context);
      context.on('close', () => open.delete(context));
    },
    async enter(file, close) {
      const left = [...open].filter((context) => owners.get(context) !== file);
      for (const context of left) {
        open.delete(context);
        try {
          await close(context);
        } catch {}
      }
      return left.length;
    },
  };
}
