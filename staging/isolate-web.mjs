import {readFile, readdir, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';

const replacements = new Map([
  ['https://gamed.simplesoft.az', 'http://127.0.0.1:43167'],
  ['wss://gamed.simplesoft.az', 'ws://127.0.0.1:43167'],
  ['https://apid.simplesoft.az', 'http://127.0.0.1:43100'],
  ['https://admind.simplesoft.az', 'http://127.0.0.1:43101'],
  ['gamed.simplesoft.az', '127.0.0.1'],
  ['apid.simplesoft.az', '127.0.0.1'],
  ['admind.simplesoft.az', '127.0.0.1'],
]);
const live = /(?:gamed|apid|admind)\.simplesoft\.az/i;
let rewritten = 0;

async function visit(dir) {
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      await visit(path);
    } else if (entry.isFile() && /\.(?:html|[cm]?js|css|svg|json|webmanifest)$/i.test(entry.name)) {
      const original = await readFile(path, 'utf8');
      let isolated = original;
      for (const [prod, stage] of replacements) isolated = isolated.replaceAll(prod, stage);
      if (live.test(isolated)) throw new Error('Unexpected production reference in staging asset: ' + path);
      if (original !== isolated) {
        await writeFile(path, isolated);
        rewritten++;
      }
    }
  }
}

if (!process.argv[2]) throw new Error('Pass a staged copy of the www assets');
await visit(resolve(process.argv[2]));
if (!rewritten) throw new Error('No live fallbacks rewritten: staging bootstrap must verify the source assets');
console.log(`Protected staging copy: rewritten ${rewritten} web assets`);
