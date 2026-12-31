// Which modules lie in what a page asks for first, and how long each is once packed.
import { build } from "vite";
import fs from "node:fs";
import path from "node:path";
const chunks = {};
await build({
  logLevel: "error",
  plugins: [
    {
      name: "say",
      generateBundle(_, b) {
        for (const c of Object.values(b))
          if (c.type === "chunk")
            chunks["/" + c.fileName] = Object.entries(c.modules).map(
              ([id, m]) => [
                id.replace(
                  /^.*\/(apps|packages|node_modules\/\.pnpm)\//,
                  "$1/",
                ),
                m.renderedLength,
              ],
            );
      },
    },
  ],
});
const { firstNames, firstFiles } = await import(
  path.resolve("deployment/first-files.mjs")
);
console.log("WEIGHT", JSON.stringify(firstFiles()));
for (const n of firstNames().desk)
  for (const [id, l] of chunks[n] ?? [])
    if (/protocol|next\/live|contracts|next\/plug/.test(id))
      console.log("MODULE", l, id);
