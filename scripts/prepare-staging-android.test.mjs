import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, access } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureStage, stageWebText, appId } from './prepare-staging-android.mjs';

const stage = ['https://game.staging.example.test', 'https://api.staging.example.test'];
test('rejects absent, unsafe, shared or production origins before creating files', () => {
    for (const bad of [undefined, 'http://test.example', 'https://a.example/a', 'https://a.example?x=1',
        'https://a.example:443', 'https://foo@a.example', 'https://a.example.',
        'https://127.0.0.1', 'https://sub.localhost', 'https://gamed.simplesoft.az',
        'https://APID.SIMPLESOFT.AZ', 'https://admind.simplesoft.az', stage[1]]) {
        assert.throws(() => configureStage(bad, stage[1]));
    }
});
test('rejects unknown production fallback and actual offline marker, not feature-detection code', () => {
    const config = configureStage(...stage);
    assert.throws(() => stageWebText('https://admind.simplesoft.az', config, false));
    assert.throws(() => stageWebText('<head><meta content="offline-tester"></head>', config, true));
    assert.doesNotThrow(() => stageWebText('const marker = "offline-tester";', config, false));
    assert.match(stageWebText('<head></head>', config, true), /connect-src 'self' https:\/\/game\.staging\.example\.test https:\/\/api\.staging\.example\.test wss:\/\/game\.staging\.example\.test/);
});
test('real prepare-only output is online, separate and staging-only', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'domino-stage-test-'));
    try {
        const out = join(dir, 'out');
        const args = [fileURLToPath(new URL('./prepare-staging-android.mjs', import.meta.url)), out, '--prepare-only'];
        const env = { ...process.env, DOMINO_STAGE_GAME_ORIGIN: stage[0], DOMINO_STAGE_API_ORIGIN: stage[1] };
        execFileSync(process.execPath, args, { env });
        assert.throws(() => execFileSync(process.execPath, args, { env, stdio: 'ignore' }));
        assert.throws(() => execFileSync(process.execPath, [args[0], out + '-bad', '--prepare-only'], {
            env: { ...env, DOMINO_STAGE_GAME_ORIGIN: 'https://gamed.simplesoft.az' }, stdio: 'ignore'
        }));
        await assert.rejects(access(out + '-bad'));
        const get = path => readFile(join(out, path), 'utf8');
        const manifest = await get('android/app/src/main/AndroidManifest.xml');
        assert.match(manifest, /android:scheme="domino-staging"/);
        assert.match(manifest, /android.permission.INTERNET/);
        assert.match(await get('android/app/build.gradle'), /applicationId "az\.simplesoft\.dominotelefon\.staging"/);
        assert.match(await get('android/app/src/main/res/values/strings.xml'), /Domino Тест/);
        assert.match(await get('www/mobile-auth-complete.html'), /domino-staging:\/\/auth-complete/);
        assert.match(await get('www/js/endpoints.js'), /api\.staging\.example\.test\/api/);
        const conf = JSON.parse(await get('capacitor.config.json'));
        assert.equal(conf.appId, appId);
        assert.deepEqual(conf.server.allowNavigation, ['game.staging.example.test', 'api.staging.example.test']);
        async function scan(folder) {
            for (const entry of await readdir(folder, { withFileTypes: true })) {
                const path = join(folder, entry.name);
                if (entry.isDirectory()) await scan(path);
                else if (/\.(?:html|js|cjs|mjs|css|json|svg|txt)$/i.test(path)) {
                    assert.doesNotMatch(await readFile(path, 'utf8'), /\b(?:apid|gamed|admind)\.simplesoft\.az\b/i);
                }
            }
        }
        await scan(join(out, 'www'));
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
