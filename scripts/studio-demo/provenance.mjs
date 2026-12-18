// Package-time only. Do not ship the checkout path, author, remote or host name.
import {execFileSync} from 'node:child_process';
import {existsSync,lstatSync,readdirSync,realpathSync} from 'node:fs';
import {basename,join} from 'node:path';

const omittedAndroidNames = new Set(['build','.gradle','.idea','assets','local.properties','keystore.properties',
    'google-services.json','capacitor-cordova-android-plugins']);

// One policy for the actual Studio copy and its source stamp. Git ignore rules
// are not an Android build filter (e.g., res/raw/*.log can be an input).
export function includeStudioAndroidEntry(path) {
    return !omittedAndroidNames.has(basename(path)) && !/\.(jks|keystore)$/i.test(path);
}

function hasUnverifiedAndroidInput(projectRoot, trackedPaths) {
    const root = join(projectRoot,'android');
    if (!existsSync(root)) return false;
    if (!lstatSync(root).isDirectory()) return true;
    const pending = ['android'];
    while (pending.length) {
        const relativeDir = pending.pop();
        for (const entry of readdirSync(join(projectRoot,relativeDir),{withFileTypes:true})) {
            if (!includeStudioAndroidEntry(entry.name)) continue;
            const relativePath = relativeDir + '/' + entry.name;
            if (entry.isDirectory()) pending.push(relativePath);
            // Don't dereference links or inspect the content of an unexpected file.
            else if (!entry.isFile() || !trackedPaths.has(relativePath)) return true;
        }
    }
    return false;
}

export function studioSourceRevision(projectRoot) {
    try {
        const env = {...process.env, GIT_OPTIONAL_LOCKS:'0'};
        for (const name of ['GIT_DIR','GIT_INDEX_FILE','GIT_WORK_TREE','GIT_COMMON_DIR']) delete env[name];
        const git = (...args) => execFileSync('git',['-C',projectRoot,...args],
            {env,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:4000,maxBuffer:262144}).trim();
        // ZIP extracts may live under an unrelated checkout. Never inherit its HEAD.
        if (realpathSync(git('rev-parse','--show-toplevel')) !== realpathSync(projectRoot)) return 'unknown';
        const sha = git('rev-parse','--verify','HEAD^{commit}');
        if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) return 'unknown';
        // Reject modified tracked files and untracked extra inputs that could enter the staged APK.
        if (git('status','--porcelain=v1','--untracked-files=no')) return 'unknown';
        if (git('ls-files','--others','--','www')) return 'unknown';
        if (git('ls-files','--others','--exclude-standard','--','scripts','package.json','package-lock.json')) return 'unknown';
        const trackedAndroid = new Set(git('ls-files','--cached','-z','--','android').split('\0'));
        if (hasUnverifiedAndroidInput(projectRoot,trackedAndroid)) return 'unknown';
        return sha;
    } catch { return 'unknown'; }
}
export function studioBuildTimestamp(epoch = process.env.SOURCE_DATE_EPOCH, now = Date.now()) {
    if (epoch !== undefined && !/^(?:0|[1-9][0-9]{0,9})$/.test(String(epoch))) {
        throw Error('Invalid SOURCE_DATE_EPOCH');
    }
    return new Date(epoch === undefined ? now : Number(epoch)*1000).toISOString();
}
