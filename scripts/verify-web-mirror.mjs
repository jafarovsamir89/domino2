import { readFile, access } from 'node:fs/promises';

const paths = [
  'js/overlay-keyboard.js', 'css/club-table.css', 'js/club-table.js', 'index.html', 'sw.js', 'css/board-beta9.css', 'js/board.js', 'shared/domino-board-core.cjs', 'shared/domino-rulesets.cjs', 'css/home-studio.css', 'css/profile.css', 'css/style.css', 'css/baku.css', 'css/studio-font.css', 'css/tile-skins.css', 'css/gift-studio.css', 'js/gift-studio.js', 'js/cosmetics-catalog.js', 'css/sound-reactions.css',
  'assets/fonts/Inter-cyrillic.woff2', 'assets/fonts/Inter-latin-ext.woff2', 'assets/fonts/Inter-latin.woff2', 'assets/fonts/Inter-OFL.txt', 'css/practice-guide.css', 'js/practice-guide.js', 'js/android-back.js', 'js/app.js', 'js/splash.js',
    ...['ivory', 'onyx', 'caspian', 'travertine', 'celadon', 'garnet', 'amethyst', 'amber', 'walnut', 'satin', 'terrazzo', 'micarta'].flatMap(name => ['back', 'face'].map(side => `assets/cosmetics/tile/${name}-${side}.svg`)),
    ...['01-walnut', '01-smoked-oak', '01-mahogany', '02-pomegranate', '02-indigo', '02-quince', '04-green-serpentine', '05-saddle-leather', '05-pine-suede', '05-wine-saffiano', '06-turquoise-rosette', '06-slip-feather', '06-red-terracotta', '07-crimson-rosettes', '07-woven-cedar', '07-copper-steps', '08-aged-bronze', '08-graphite-steel', '08-hammered-copper'].map(name => `assets/cosmetics/table/set-${name}.webp`),
   'assets/cosmetics/table/table_skin_03.webp', 'assets/cosmetics/table/table_skin_05.webp',
  'assets/sounds/reactions/wow.mp3', 'assets/sounds/reactions/laugh.mp3', 'js/sound-reactions.js',
  'js/network.js', 'js/voice.js', 'js/sounds.js', 'js/renderer.js', 'js/konvaBoardRenderer.js', 'js/translations.js'
];

let mismatches = 0;
for (const path of paths) {
  const [source, mirror] = await Promise.all([
    readFile(new URL(`../${path}`, import.meta.url)),
    readFile(new URL(`../www/${path}`, import.meta.url))
  ]);
  if (!source.equals(mirror)) {
    console.error(`Web asset differs from Android mirror: ${path}`);
    mismatches++;
  }
}
// The worker keys its cache by the complete URL, including a version query.
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const worker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
const precache = worker.match(/const ASSETS = \[([\s\S]*?)\];/)?.[1] ?? '';
const pathsInWorker = new Set([...precache.matchAll(/'([^']+)'/g)].map(([, path]) => path));
const base = new URL('https://offline.local/');
async function checkEntry(path, from = base) {
  const url = new URL(path, from);
  if (url.origin !== base.origin || !/^\/(css|js|shared)\//.test(url.pathname)) return;
  if (!pathsInWorker.has(url.pathname + url.search)) {
    console.error(`Offline cache is missing exact entry: ${url.pathname + url.search}`);
    mismatches++;
  }
}
for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  await checkEntry(url);
}
for (const path of ['/js/app.js', '/js/renderer.js']) {
  const source = await readFile(new URL('..' + path, import.meta.url), 'utf8');
  for (const [, dependency] of source.matchAll(/^import\s+.*?['"](\.\/[^'"]+)['"]/gm)) {
    await checkEntry(dependency, new URL(path, base));
  }
}
for (const path of pathsInWorker) {
  if (path === '/') continue;
  try {
    await access(new URL('../www' + new URL(path, base).pathname, import.meta.url));
  } catch {
    console.error(`Offline cache lists an asset absent from Android web files: ${path}`);
    mismatches++;
  }
}
if (mismatches) process.exitCode = 1;
else console.log(`Verified ${paths.length} web assets match the Android mirror.`);
