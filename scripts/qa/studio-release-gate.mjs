// Run after prepare-studio-android. Read-only, offline. This is not a substitute
// for inspecting the final signed APK manifest and testing a store track.
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { studioVersion } from '../studio-demo/version.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
if (!process.argv[2]) throw Error('Usage: node scripts/qa/studio-release-gate.mjs <prepared-studio-dir> [version-code]');
const dir = resolve(process.argv[2]);
const {name, code} = studioVersion(process.argv[3]);
const read = file => readFile(file, 'utf8');
const json = async file => JSON.parse(await read(file));
const absent = async file => {
    try { await access(file); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    throw new Error('Unexpected artifact: ' + file);
};
const cfg = await json(resolve(dir, 'capacitor.config.json'));
assert.equal(cfg.appId, 'az.simplesoft.dominotelefon.studio');
assert.equal(cfg.server.hostname, 'studio-domino.localhost');
assert.equal(cfg.android.allowMixedContent, false);
const grd = await read(resolve(dir, 'android/app/build.gradle'));
assert.ok(grd.includes('applicationId "' + cfg.appId + '"'));
assert.ok(grd.includes('versionName "' + name + '"'));
assert.match(grd, new RegExp('\\bversionCode\\s+' + code + '\\b'));
const manifest = await read(resolve(dir, 'android/app/src/main/AndroidManifest.xml'));
for (const perm of ['INTERNET','RECORD_AUDIO','MODIFY_AUDIO_SETTINGS','POST_NOTIFICATIONS']) {
    assert.ok(manifest.includes('android:name="android.permission.' + perm + '" tools:node="remove"'), perm);
}
const nativeAssets = resolve(dir, 'android/app/src/main/assets');
assert.deepEqual(await json(resolve(nativeAssets, 'capacitor.plugins.json')), []);
let provenance;
for (const web of [resolve(nativeAssets, 'public'), resolve(dir, 'www')]) {
    const html = await read(resolve(web, 'index.html'));
    assert.ok(html.includes('name="domino-studio-version" content="' + name + '"'));
    assert.ok(html.includes('name="domino-studio-code" content="' + code + '"'));
    assert.ok(html.includes("connect-src 'none'") && html.includes("worker-src 'none'"));
    const source = html.match(/<meta name="domino-studio-source" content="(unknown|[0-9a-f]{40}|[0-9a-f]{64})">/)?.[1];
    const built = html.match(/<meta name="domino-studio-built-at" content="([^"]+)">/)?.[1];
    assert.ok(source && built && new Date(built).toISOString() === built, 'Missing valid stamped provenance');
    if (provenance) assert.deepEqual({source,built}, provenance);
    provenance = {source,built};
    assert.ok(html.includes('studio-demo/bootstrap.js'));
    assert.doesNotMatch(html, /navigator\.serviceWorker\.register/);
    await absent(resolve(web, 'sw.js'));
}
assert.equal((await json(resolve(root, 'capacitor.config.json'))).appId, 'az.simplesoft.dominotelefon');
for (const normal of [root, resolve(root, 'www')]) {
    assert.doesNotMatch(await read(resolve(normal, 'index.html')), /studio-demo\/|name="domino-studio-/);
    await absent(resolve(normal, 'studio-demo'));
}
console.log('PASS: staged Android config/manifest, two web copies, production source separation; ' + name + ' (' + code + ').');
