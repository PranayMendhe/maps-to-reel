import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const outDir = path.join(root, "dist", "client");

await mkdir(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, "src", "client", "main.ts")],
  bundle: true,
  outfile: path.join(outDir, "main.js"),
  format: "esm",
  target: "es2022",
  sourcemap: true,
  logLevel: "info",
});

await copyFile(path.join(root, "src", "client", "index.html"), path.join(outDir, "index.html"));
await copyFile(path.join(root, "src", "client", "style.css"), path.join(outDir, "style.css"));

console.log("Client build complete ->", outDir);
