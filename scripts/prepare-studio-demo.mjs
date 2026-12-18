import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { studioCatalogSource } from "./studio-demo/cosmetics-catalog.mjs";

import { studioVersion } from "./studio-demo/version.mjs";
import { studioSourceRevision, studioBuildTimestamp } from "./studio-demo/provenance.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const original = resolve(root, "www");
const arg = process.argv[2];
if (!arg || process.argv.length > 4) throw new Error("Usage: node scripts/prepare-studio-demo.mjs <new-output-dir> [version-code]");
const version = studioVersion(process.argv[3]);
const sourceRevision = studioSourceRevision(root);
const builtAt = studioBuildTimestamp();
const out = resolve(arg);
if (out === original || out.startsWith(original + sep)) throw new Error("Use a separate, new output directory");

const modules = ["fixture.js", "bootstrap.js", "demo.css"];
for (const name of modules) await readFile(resolve(root, "scripts/studio-demo", name));
let html = await readFile(resolve(original, "index.html"), "utf8");
const charset = '<meta charset="UTF-8">';
const count = (source, key) => source.split(key).length - 1;
if (count(html, charset) !== 1 || count(html, "</head>") !== 1) throw new Error("Web bundle head changed, verify bootstrap ordering");
const scripts = [...html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)].filter(match =>
  match[0].includes('navigator.serviceWorker.register("sw.js")'));
if (scripts.length !== 1) throw new Error("Expected one service-worker registration in the normal bundle");
html = html.replace(scripts[0][0], "");
const policy = [
  "default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data:", "media-src 'self' blob:",
  "connect-src 'none'", "worker-src 'none'", "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"
].join("; ");
html = html.replace(charset, charset + `
    <meta name="domino-studio-build" content="offline-tester">
    <meta name="domino-studio-source" content="${sourceRevision}">
    <meta name="domino-studio-built-at" content="${builtAt}">
    <meta name="domino-studio-version" content="${version.name}">
    <meta name="domino-studio-code" content="${version.code}">
    <meta http-equiv="Content-Security-Policy" content="${policy}">
    <script src="studio-demo/catalog.js"></script>
    <script src="studio-demo/fixture.js"></script>
    <script src="studio-demo/bootstrap.js"></script>`)
  .replace("</head>", '    <link rel="stylesheet" href="studio-demo/demo.css">\n</head>');

await mkdir(out); // Deliberately refuse overwrite or merging with another build.
await cp(original, out, { recursive: true, filter: (source) => source !== resolve(original, "sw.js") });
await mkdir(resolve(out, "studio-demo"));
for (const name of modules) {
  const src = resolve(root, "scripts/studio-demo", name);
  await copyFile(src, resolve(out, "studio-demo", name));
}
await writeFile(resolve(out, "studio-demo/catalog.js"), studioCatalogSource);
await writeFile(resolve(out, "index.html"), html);
console.log("Prepared isolated Studio tester web bundle.");
