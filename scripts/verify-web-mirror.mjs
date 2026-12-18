import { readFile } from 'node:fs/promises';

const paths = [
  'index.html', 'sw.js', 'css/style.css', 'css/baku.css', 'css/studio-font.css', 'css/tile-skins.css', 'css/gift-studio.css', 'js/gift-studio.js', 'css/sound-reactions.css',
  'assets/fonts/Inter-cyrillic.woff2', 'assets/fonts/Inter-latin-ext.woff2', 'assets/fonts/Inter-latin.woff2', 'assets/fonts/Inter-OFL.txt', 'css/practice-guide.css', 'js/practice-guide.js', 'js/app.js', 'js/splash.js',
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
if (mismatches) process.exitCode = 1;
else console.log(`Verified ${paths.length} web assets match the Android mirror.`);
