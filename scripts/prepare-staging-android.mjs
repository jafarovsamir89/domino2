import { cp, mkdir, readFile, readdir, realpath, symlink, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { isIP } from 'node:net';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { includeStudioAndroidEntry } from './studio-demo/provenance.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
export const appId = 'az.simplesoft.dominotelefon.staging';
const appName = 'Domino Тест';
const legacyGame = 'gamed.simplesoft.az';
const legacyApi = 'apid.simplesoft.az';
const productionHost = /\b(?:gamed|apid|admind)\.simplesoft\.az\b/i;

function origin(value, label) {
    const url = new URL(value || 'invalid');
    if (!/^https:\/\/[a-z0-9.-]+\/?$/i.test(value) || url.protocol !== 'https:' ||
        url.pathname !== '/' || url.hostname.endsWith('.') || !url.hostname.includes('.') ||
        isIP(url.hostname) || productionHost.test(url.hostname) ||
        /(?:^|\.)(?:localhost|local|internal|invalid)$/i.test(url.hostname)) {
        throw Error(label + ' must be an explicit non-production HTTPS DNS origin with no port, path or credentials');
    }
    return url;
}

export function configureStage(gameValue, apiValue) {
    const game = origin(gameValue, 'DOMINO_STAGE_GAME_ORIGIN');
    const api = origin(apiValue, 'DOMINO_STAGE_API_ORIGIN');
    if (game.hostname === api.hostname) throw Error('Use distinct staging game and API hosts');
    return { game, api, ws: 'wss://' + game.host };
}

export function stageWebText(text, config, html) {
    const { game, api, ws } = config;
    let staged = text.replaceAll(legacyGame, game.hostname).replaceAll(legacyApi, api.hostname)
        .replace(/\s*\|\| host === 'admind\.simplesoft\.az'/g, '')
        .replaceAll('domino://auth-complete', 'domino-staging://auth-complete');
    if (productionHost.test(staged) || (html && /<meta[^>]*offline-tester/i.test(staged))) {
        throw Error('Production hostname or offline tester marker in staging asset');
    }
    if (html) {
        if (!/<head\s*>/i.test(staged) || /http-equiv=[^>]*content-security-policy/i.test(staged)) {
            throw Error('Cannot prepend staging connection policy');
        }
        staged = staged.replace(/<head\s*>/i, (head) => head + '\n    <meta http-equiv="Content-Security-Policy" content="connect-src \'self\' ' +
            game.origin + ' ' + api.origin + ' ' + ws + '">');
    }
    return staged;
}

async function walk(dir, callback) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) await walk(path, callback);
        else if (entry.isFile()) await callback(path);
        else throw Error('Unexpected non-file staging input: ' + basename(path));
    }
}

function change(text, re, value) {
    if (!re.test(text)) throw Error('Android staging source changed: ' + re);
    return text.replace(re, value);
}

async function prepare(out, config, prepareOnly) {
    await mkdir(out); // Refuse to override an existing build, checkout or test folder.
    const web = join(out, 'www');
    await cp(join(root, 'www'), web, { recursive: true });
    await walk(web, async path => {
        if (/\.(?:html|js|cjs|mjs|json|css|svg|txt)$/i.test(path)) {
            await writeFile(path, stageWebText(await readFile(path, 'utf8'), config, path.endsWith('.html')));
        }
    });
    const android = join(out, 'android');
    await cp(join(root, 'android'), android, { recursive: true, filter: includeStudioAndroidEntry });
    await cp(join(root, 'package.json'), join(out, 'package.json'));
    const capacitor = {
        appId, appName, webDir: 'www', bundledWebRuntime: false,
        server: { hostname: 'domino-staging.localhost', androidScheme: 'https', allowNavigation: [config.game.hostname, config.api.hostname] },
        android: { allowMixedContent: false }
    };
    await writeFile(join(out, 'capacitor.config.json'), JSON.stringify(capacitor, null, 2) + '\n');
    await writeFile(join(out, 'STAGING_BUILD.txt'), 'Online staging only. No production signing key or Play upload.\n');

    const mutate = async (file, fn) => {
        const path = join(android, file);
        await writeFile(path, fn(await readFile(path, 'utf8')));
    };
    await mutate('app/build.gradle', text => change(text, /applicationId\s+"az\.simplesoft\.dominotelefon"/,
        'applicationId "' + appId + '"').replace(/versionName\s+"([^"]+)"/, 'versionName "$1-staging"'));
    await mutate('app/src/main/AndroidManifest.xml', text => change(text, /android:scheme="domino" android:host="auth-complete"/,
        'android:scheme="domino-staging" android:host="auth-complete"'));
    await mutate('app/src/main/res/values/strings.xml', text => {
        text = change(text, /(<string name="(?:app_name|title_activity_main)">)[^<]+/g, '$1' + appName);
        return change(text, /(<string name="(?:package_name|custom_url_scheme)">)[^<]+/g, '$1' + appId);
    });
    await mutate('app/src/main/java/az/simplesoft/dominotelefon/MainActivity.java',
        text => change(text, /[ \t]*registerPlugin\(DominoGoogleAuthPlugin\.class\);\n/,
            '        // Staging has no native Google credentials; use test accounts.\n'));

    if (!prepareOnly) {
        await symlink(await realpath(join(root, 'node_modules')), join(out, 'node_modules'), 'junction');
        execFileSync(process.execPath, [join(out, 'node_modules/@capacitor/cli/bin/capacitor'), 'sync', 'android'],
            { cwd: out, stdio: 'inherit' });
        const pluginPath = join(android, 'app/src/main/assets/capacitor.plugins.json');
        const plugins = JSON.parse(await readFile(pluginPath, 'utf8'));
        if (!plugins.some(plugin => plugin.pkg === '@capacitor/browser')) throw Error('Browser plugin missing');
        await writeFile(pluginPath, JSON.stringify(plugins.filter(plugin => plugin.pkg !== '@capacitor/push-notifications'), null, 2) + '\n');
        await mutate('app/capacitor.build.gradle',
            text => change(text, /^[ \t]*implementation project\(':capacitor-push-notifications'\)[ \t]*\n/m, ''));
    }
    console.log(prepareOnly ? 'Prepared isolated staging project (Capacitor sync not run).' : 'Synchronized isolated staging project. Build Android assembleDebug from generated android folder.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const [destination, flag, ...extra] = process.argv.slice(2);
    if (!destination || (flag && flag !== '--prepare-only') || extra.length) {
        throw Error('Usage: set both DOMINO_STAGE_GAME_ORIGIN and DOMINO_STAGE_API_ORIGIN then run node scripts/prepare-staging-android.mjs <new-dir> [--prepare-only]');
    }
    await prepare(resolve(destination), configureStage(process.env.DOMINO_STAGE_GAME_ORIGIN, process.env.DOMINO_STAGE_API_ORIGIN), flag === '--prepare-only');
}
